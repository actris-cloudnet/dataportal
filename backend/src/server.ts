import * as express from "express";
import * as http from "node:http";
import * as querystring from "node:querystring";
import { ErrorRequestHandler, RequestHandler } from "express";
import * as passport from "passport";
import { Strategy as OrcidStrategy } from "passport-orcid";
import { Strategy as CookieStrategy } from "passport-cookie";
import { BasicStrategy } from "passport-http";
import * as cookieParser from "cookie-parser";

import { RequestError } from "./entity/RequestError";
import { getIpLookup } from "./lib";
import { Middleware } from "./lib/middleware";
import { FileRoutes } from "./routes/file";
import { SiteRoutes } from "./routes/site";
import { CollectionRoutes } from "./routes/collection";
import { UploadRoutes } from "./routes/upload";
import { VisualizationRoutes } from "./routes/visualization";
import { InstrumentRoutes } from "./routes/instrument";
import { ProductRoutes } from "./routes/product";
import { ModelRoutes } from "./routes/model";
import { DownloadRoutes } from "./routes/download";
import { CalibrationRoutes } from "./routes/calibration";
import { InstrumentLogRoutes } from "./routes/instrumentLog";
import { QualityReportRoutes } from "./routes/qualityreport";
import { UserAccountRoutes } from "./routes/userAccount";
import { PublicationRoutes } from "./routes/publication";
import { Authenticator, Authorizator, AuthTokenStrategy } from "./lib/auth";
import { PermissionType } from "./entity/Permission";
import { UserActivationRoutes } from "./routes/userActivation";
import { ReferenceRoutes } from "./routes/reference";
import { FeedbackRoutes } from "./routes/feedback";
import { AppDataSource } from "./data-source";
import { Options as RateLimitOptions, rateLimit } from "express-rate-limit";
import { QueueRoutes } from "./routes/queue";
import { QueueService } from "./lib/queue";
import { ProductAvailabilityRoutes } from "./routes/productAvailability";
import { StatisticsRoutes } from "./routes/statistics";
import { DataCiteService } from "./lib/datacite";
import { CitationService } from "./lib/cite";
import env from "./lib/env";
import { MetricsService } from "./lib/metrics";
import { TaskStatus } from "./entity/Task";
import { NewsRoutes } from "./routes/news";
import { StatisticsDvasRoutes } from "./routes/statisticsDvas";

async function createServer(): Promise<void> {
  const port = 3000;
  const app = express();
  app.use(cookieParser());

  await AppDataSource.initialize();
  const ipLookup = await getIpLookup({ watchForUpdates: true });
  const middleware = new Middleware(AppDataSource);

  const authenticator = new Authenticator(AppDataSource);
  const authorizator = new Authorizator(AppDataSource);
  const queueService = new QueueService(AppDataSource);
  const citationService = new CitationService(AppDataSource);
  const dataCiteService = new DataCiteService(citationService);
  const metricsService = new MetricsService();
  metricsService.addInstantMetric("queue", "created", () => queueService.count({ status: TaskStatus.CREATED }));
  metricsService.addInstantMetric("queue", "failed", () => queueService.count({ status: TaskStatus.FAILED }));
  metricsService.start();

  await queueService.initializeLocks();
  let rateLimitMiddleware: (options?: Partial<RateLimitOptions>) => RequestHandler;
  if (process.env.NODE_ENV === "production") {
    setInterval(
      () => {
        try {
          queueService.breakLocks();
        } catch (err) {
          console.error("Failed to break locks:", err);
        }
        queueService.cleanOldTasks().catch((err) => console.error("Failed to clean up tasks:", err));
      },
      5 * 60 * 1000,
    );
    setInterval(
      () => {
        AppDataSource.query("REFRESH MATERIALIZED VIEW download_stats").catch((err) =>
          console.error("Failed to update 'download_stats' materialized view:", err),
        );
      },
      6 * 60 * 60 * 1000,
    );
    setInterval(
      () => {
        AppDataSource.query("REFRESH MATERIALIZED VIEW instrument_latest_upload").catch((err) =>
          console.error("Failed to update 'instrument_latest_upload' materialized view:", err),
        );
      },
      60 * 60 * 1000,
    );
    rateLimitMiddleware = rateLimit;
  } else {
    rateLimitMiddleware = (_options) => (_req, _res, next) => next();
  }

  const fileRoutes = new FileRoutes(AppDataSource);
  const siteRoutes = new SiteRoutes(AppDataSource);
  const prodRoutes = new ProductRoutes(AppDataSource);
  const instrRoutes = new InstrumentRoutes(AppDataSource);
  const vizRoutes = new VisualizationRoutes(AppDataSource, fileRoutes);
  const uploadRoutes = new UploadRoutes(AppDataSource, queueService, authenticator, metricsService);
  const collRoutes = new CollectionRoutes(AppDataSource, dataCiteService);
  const modelRoutes = new ModelRoutes(AppDataSource);
  const dlRoutes = new DownloadRoutes(AppDataSource, fileRoutes, uploadRoutes, ipLookup, citationService);
  const calibRoutes = new CalibrationRoutes(AppDataSource);
  const instrumentLogRoutes = new InstrumentLogRoutes(AppDataSource);
  const qualityRoutes = new QualityReportRoutes(AppDataSource, fileRoutes);
  const publicationRoutes = new PublicationRoutes(AppDataSource);
  const userActivationRoutes = new UserActivationRoutes(AppDataSource);
  const userAccountRoutes = new UserAccountRoutes(AppDataSource);
  const referenceRoutes = new ReferenceRoutes(AppDataSource, citationService);
  const feedbackRoutes = new FeedbackRoutes(AppDataSource);
  const queueRoutes = new QueueRoutes(AppDataSource, queueService);
  const productAvailabilityRoutes = new ProductAvailabilityRoutes(AppDataSource);
  const statsRoutes = new StatisticsRoutes(AppDataSource);
  const statsDvasRoutes = new StatisticsDvasRoutes(AppDataSource);
  const newsRoutes = new NewsRoutes(AppDataSource, authenticator);

  const errorHandler: ErrorRequestHandler = (err: RequestError, req, res, next) => {
    console.error(
      JSON.stringify({
        req: { method: req.method, url: req.url, body: req.is("json") ? req.body : "[Redacted]" },
        err,
      }),
    );
    if (!res.headersSent) {
      delete err.params;
      const status = err.status || 500;
      res.status(status);
      if (err.plaintext) {
        res.send(err.errors);
      } else {
        res.send(err);
      }
    }
    next();
  };

  const errorAsPlaintext: ErrorRequestHandler = (err: RequestError | Error, _req, res, next) => {
    if (!(err instanceof Error)) {
      err.plaintext = true;
    }
    next(err);
  };

  app.set("query parser", (str: string) => {
    // Custom mix between the builtin "simple" and "extended" functions, because
    // we don't need complex features of "extended" and qs 6.14.1 used by
    // "extended" introduced a default limit of 20 items for arrays.
    const qs = querystring.parse(str);
    for (const key of Object.keys(qs)) {
      if (key.endsWith("[]")) {
        qs[key.slice(0, -2)] = qs[key];
        delete qs[key];
      }
    }
    return qs;
  });
  app.set("trust proxy", true);

  if (process.env.NODE_ENV !== "production") {
    app.use(function (_req, res, next) {
      res.header("Access-Control-Allow-Origin", "http://127.0.0.1:8080");
      res.header("Access-Control-Allow-Credentials", "true");
      res.header(
        "Access-Control-Allow-Headers",
        "Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Auth-Token",
      );
      res.header("Access-Control-Allow-Methods", "*");
      next();
    });
  }

  // Auth
  if (env.ORCID_CLIENT_ID && env.ORCID_CLIENT_SECRET) {
    passport.use(
      new OrcidStrategy(
        {
          sandbox: process.env.NODE_ENV !== "production",
          clientID: env.ORCID_CLIENT_ID,
          clientSecret: env.ORCID_CLIENT_SECRET,
          callbackURL: `${env.DP_BACKEND_URL}/auth/orcid/callback`,
        },
        (accessToken, refreshToken, params, profile, done) => {
          authenticator
            .orcidLogin(params)
            .then((user) => done(null, user))
            .catch((err) => done(err));
        },
      ),
    );
    app.get("/api/auth/orcid", authenticator.nextCookie, passport.authenticate("orcid", { session: false }));
    app.get(
      "/api/auth/orcid/callback",
      passport.authenticate("orcid", {
        session: false,
        failureRedirect: `${env.DP_FRONTEND_URL}/login?fail=orcid`,
      }),
      authenticator.orcidCallback,
    );
  }
  const tokenVerifyCallback = (token: string, done: (error: any, user?: any) => void) => {
    authenticator
      .tokenLogin(token)
      .then((user) => done(null, user))
      .catch((err) => done(err));
  };
  passport.use(new CookieStrategy(tokenVerifyCallback));
  passport.use(
    new BasicStrategy((username, password, done) => {
      authenticator
        .basicLogin(username, password)
        .then((user) => done(null, user))
        .catch((err) => done(err));
    }),
  );
  passport.use("authtoken", new AuthTokenStrategy(tokenVerifyCallback));
  app.post(
    "/api/auth/login",
    rateLimitMiddleware({ windowMs: 60 * 60 * 1000, limit: 10 }),
    express.json(),
    authenticator.logIn,
  );
  app.get("/api/auth/me", passport.authenticate("cookie", { session: false }), authenticator.userInfo);
  app.post("/api/auth/logout", passport.authenticate("cookie", { session: false }), authenticator.logOut);
  app.post(
    "/api/auth/token",
    rateLimitMiddleware({ windowMs: 60 * 60 * 1000, limit: 10 }),
    passport.authenticate("cookie", { session: false }),
    authenticator.generateToken,
  );

  // public (changes to these require changes to API docs)
  app.get(
    "/api/search",
    middleware.filesValidator,
    middleware.filesQueryAugmenter,
    middleware.checkParamsExistInDb,
    fileRoutes.search,
  );
  app.get(
    "/api/files",
    middleware.filesValidator,
    middleware.filesQueryAugmenter,
    middleware.checkParamsExistInDb,
    fileRoutes.files,
  );
  app.get(
    "/api/model-files",
    middleware.filesValidator,
    middleware.modelFilesValidator,
    middleware.filesQueryAugmenter,
    middleware.checkParamsExistInDb,
    fileRoutes.modelFiles,
  );
  app.get("/api/files/:uuid", middleware.validateUuidParam, fileRoutes.file);
  app.get("/api/files/:uuid/versions", middleware.validateUuidParam, fileRoutes.fileVersions);
  app.get("/api/sites", siteRoutes.sites);
  app.get("/api/sites/:siteId", middleware.optionalAuth, siteRoutes.site);
  app.get("/api/products", prodRoutes.products);
  app.get("/api/instruments", instrRoutes.instruments);
  app.get("/api/instruments/:instrumentId", instrRoutes.instrument);
  app.get("/api/models", modelRoutes.models);
  app.get("/api/models/:modelId", modelRoutes.model);
  app.get("/api/products/variables", prodRoutes.productVariables);
  app.get("/api/products/:productId", prodRoutes.product);
  app.get("/api/products/:productId/variables", prodRoutes.productVariable);
  app.get(
    "/api/visualizations",
    middleware.filesValidator,
    middleware.filesQueryAugmenter,
    middleware.checkParamsExistInDb,
    vizRoutes.visualization,
  );
  app.get("/api/visualizations/:uuid", middleware.validateUuidParam, vizRoutes.visualizationForSourceFile);
  app.get("/api/calibration", calibRoutes.calibration);
  app.put(
    "/api/calibration",
    passport.authenticate("basic", { session: false }),
    authorizator.verifyPermission(PermissionType.canCalibrate),
    express.json(),
    calibRoutes.putCalibration,
  );
  app.get(
    "/api/instrument-logs",
    passport.authenticate(["cookie", "basic", "authtoken"], { session: false }),
    instrumentLogRoutes.getLogs,
  );
  app.post(
    "/api/instrument-logs",
    passport.authenticate(["cookie", "basic", "authtoken"], { session: false }),
    express.json(),
    instrumentLogRoutes.postLog,
  );
  app.put(
    "/api/instrument-logs/:id",
    passport.authenticate(["cookie", "basic", "authtoken"], { session: false }),
    express.json(),
    instrumentLogRoutes.putLog,
  );
  app.delete(
    "/api/instrument-logs/:id",
    passport.authenticate(["cookie", "basic", "authtoken"], { session: false }),
    instrumentLogRoutes.deleteLog,
  );
  app.post(
    "/api/instrument-logs/:id/images",
    passport.authenticate(["cookie", "basic", "authtoken"], { session: false }),
    instrumentLogRoutes.postImage,
  );
  app.get(
    "/api/instrument-logs/:id/images/:imageId",
    passport.authenticate(["cookie", "basic", "authtoken"], { session: false }),
    instrumentLogRoutes.getImage,
  );
  app.delete(
    "/api/instrument-logs/:id/images/:imageId",
    passport.authenticate(["cookie", "basic", "authtoken"], { session: false }),
    instrumentLogRoutes.deleteImage,
  );
  app.get(
    "/api/raw-files",
    middleware.filesValidator,
    middleware.filesQueryAugmenter,
    middleware.checkParamsExistInDb,
    uploadRoutes.listMetadata(false),
  );
  app.get("/api/raw-files/:uuid", middleware.validateUuidParam, uploadRoutes.metadataByUuid);
  app.get(
    "/api/raw-model-files",
    middleware.filesValidator,
    middleware.filesQueryAugmenter,
    middleware.checkParamsExistInDb,
    uploadRoutes.listMetadata(false),
  );
  app.get("/api/raw-model-files/:uuid", middleware.validateUuidParam, uploadRoutes.metadataByUuid);
  app.put(
    "/api/raw-files/:uuid/status",
    middleware.validateUuidParam,
    passport.authenticate(["basic", "cookie"], { session: false }),
    authorizator.verifyPermission(PermissionType.canDelete),
    express.json(),
    uploadRoutes.updateStatus,
  );

  // public/internal
  app.get("/api/uploaded-metadata", uploadRoutes.listInstrumentsFromMetadata);
  app.post(
    "/api/collection",
    rateLimitMiddleware({ windowMs: 60 * 1000, limit: 10 }),
    express.json({ limit: "1mb" }),
    collRoutes.postCollection,
  );
  app.get("/api/collection/:uuid", middleware.validateUuidParam, collRoutes.collection);
  app.get("/api/collection/:uuid/files", middleware.validateUuidParam, collRoutes.collectionFiles);
  app.post(
    "/api/generate-pid",
    rateLimitMiddleware({ windowMs: 60 * 1000, limit: 10 }),
    express.json(),
    collRoutes.generatePid,
  );
  app.get("/api/download/product/:uuid/:filename", middleware.validateUuidParam, dlRoutes.product);
  app.get("/api/download/raw/:uuid/:filename", middleware.validateUuidParam, dlRoutes.raw);
  app.get("/api/download/collection/:uuid", middleware.validateUuidParam, dlRoutes.collection);
  app.get("/api/download/image/*s3key", dlRoutes.image);
  app.get("/api/quality/:uuid", middleware.validateUuidParam, qualityRoutes.qualityReport);
  app.get(
    "/api/reference/:uuid/:type",
    middleware.validateUuidParam,
    middleware.validateCitationType,
    middleware.validateCitationFormat,
    referenceRoutes.getReference,
  );
  app.get("/api/sites/:siteId/locations", siteRoutes.location);
  app.get("/api/sites/:siteId/contacts", middleware.optionalAuth, siteRoutes.listContacts);
  app.post(
    "/api/sites/:siteId/contacts",
    passport.authenticate(["cookie", "basic"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageContacts),
    express.json(),
    siteRoutes.postContact,
  );
  app.put(
    "/api/sites/:siteId/contacts/:contactId",
    passport.authenticate(["cookie", "basic"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageContacts),
    express.json(),
    siteRoutes.putContact,
  );
  app.delete(
    "/api/sites/:siteId/contacts/:contactId",
    passport.authenticate(["cookie", "basic"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageContacts),
    siteRoutes.deleteContact,
  );
  app.put(
    "/api/sites/:siteId/description",
    passport.authenticate(["cookie", "basic"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageSiteDescriptions),
    express.json(),
    siteRoutes.putDescription,
  );
  app.get(
    "/api/persons/orcid/:orcid",
    passport.authenticate(["cookie", "basic"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageContacts),
    siteRoutes.personByOrcid,
  );
  app.get(
    "/api/persons/search",
    passport.authenticate(["cookie", "basic"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageContacts),
    siteRoutes.searchPersons,
  );
  app.get("/api/product-availability", productAvailabilityRoutes.productAvailability);
  app.get("/api/upload-amount", productAvailabilityRoutes.uploadAmount);
  app.post(
    "/api/feedback",
    rateLimitMiddleware({ windowMs: 60 * 1000, limit: 10 }),
    express.json(),
    feedbackRoutes.postFeedback,
  );
  app.get("/api/instrument-pids", instrRoutes.listInstrumentPids);
  app.get("/api/instrument-pids/:uuid", middleware.validateUuidParam, instrRoutes.instrumentPid);
  app.get(
    "/api/instrument-pids/:uuid/contacts",
    middleware.validateUuidParam,
    middleware.optionalAuth,
    instrRoutes.listContacts,
  );
  app.post(
    "/api/instrument-pids/:uuid/contacts",
    middleware.validateUuidParam,
    passport.authenticate(["cookie", "basic"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageContacts),
    express.json(),
    instrRoutes.postContact,
  );
  app.put(
    "/api/instrument-pids/:uuid/contacts/:contactId",
    middleware.validateUuidParam,
    passport.authenticate(["cookie", "basic"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageContacts),
    express.json(),
    instrRoutes.putContact,
  );
  app.delete(
    "/api/instrument-pids/:uuid/contacts/:contactId",
    middleware.validateUuidParam,
    passport.authenticate(["cookie", "basic"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageContacts),
    instrRoutes.deleteContact,
  );
  app.get("/api/instrument-pids/:uuid/locations", middleware.validateUuidParam, instrRoutes.listLocations);
  app.get("/api/instrument-pids/:uuid/locations/:id", middleware.validateUuidParam, instrRoutes.getLocation);
  app.post(
    "/api/instrument-pids/:uuid/locations",
    middleware.validateUuidParam,
    passport.authenticate(["cookie", "basic"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageInstrumentLocations),
    express.json(),
    instrRoutes.postLocation,
  );
  app.put(
    "/api/instrument-pids/:uuid/locations/:id",
    middleware.validateUuidParam,
    passport.authenticate(["cookie", "basic"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageInstrumentLocations),
    express.json(),
    instrRoutes.putLocation,
  );
  app.delete(
    "/api/instrument-pids/:uuid/locations/:id",
    middleware.validateUuidParam,
    passport.authenticate(["cookie", "basic"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageInstrumentLocations),
    instrRoutes.deleteLocation,
  );
  app.get("/api/nominal-instrument", instrRoutes.nominalInstrument);
  app.get("/api/sites/:siteId/nominal-instruments", instrRoutes.listNominalInstruments);
  app.post(
    "/api/sites/:siteId/nominal-instruments",
    passport.authenticate(["cookie", "basic"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageNominalInstruments),
    express.json(),
    instrRoutes.postNominalInstrument,
  );
  app.put(
    "/api/sites/:siteId/nominal-instruments/:productId/:measurementDate",
    passport.authenticate(["cookie", "basic"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageNominalInstruments),
    express.json(),
    instrRoutes.putNominalInstrument,
  );
  app.delete(
    "/api/sites/:siteId/nominal-instruments/:productId/:measurementDate",
    passport.authenticate(["cookie", "basic"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageNominalInstruments),
    instrRoutes.deleteNominalInstrument,
  );

  // TODO: Deprecated. Needed for now, but in the future these should public and
  // properly documented.
  app.get("/api/upload-dateforsize", uploadRoutes.dateforsize);
  app.get("/api/file-dateforsize", fileRoutes.dateforsize);
  app.get(
    "/api/upload-metadata",
    express.json(),
    middleware.filesValidator,
    middleware.filesQueryAugmenter,
    middleware.checkParamsExistInDb,
    uploadRoutes.listMetadata(true),
  );
  app.get(
    "/api/upload-model-metadata",
    express.json(),
    middleware.filesValidator,
    middleware.filesQueryAugmenter,
    middleware.checkParamsExistInDb,
    uploadRoutes.listMetadata(true),
  );

  app.get("/upload/metadata/:checksum", middleware.validateMD5Param, uploadRoutes.metadataByChecksum, errorAsPlaintext);

  app.post(
    "/upload/metadata",
    passport.authenticate("basic", { session: false }),
    express.json(),
    uploadRoutes.validateMetadata,
    uploadRoutes.validateFilename,
    uploadRoutes.postMetadata,
    errorAsPlaintext,
  );
  app.put(
    "/upload/data/:checksum",
    middleware.validateMD5Param,
    passport.authenticate("basic", { session: false }),
    express.raw({ limit: "100gb" }),
    uploadRoutes.putData,
    errorAsPlaintext,
  );

  // Model data upload
  app.post(
    "/model-upload/metadata",
    passport.authenticate("basic", { session: false }),
    express.json(),
    uploadRoutes.validateMetadata,
    uploadRoutes.validateFilename,
    uploadRoutes.postMetadata,
  );

  app.put(
    "/model-upload/data/:checksum",
    middleware.validateMD5Param,
    passport.authenticate("basic", { session: false }),
    express.raw({ limit: "1gb" }),
    uploadRoutes.putData,
  );

  app.get("/credentials/:token", userActivationRoutes.get);
  app.post("/credentials/:token", userActivationRoutes.post);

  // private
  app.put("/files/:filename", express.json(), fileRoutes.putFile);
  app.post("/files/", express.json(), fileRoutes.postFile);
  app.post("/upload-metadata", express.json(), uploadRoutes.updateMetadata);
  app.get(
    "/upload-metadata",
    express.json(),
    middleware.filesValidator,
    middleware.filesQueryAugmenter,
    middleware.checkParamsExistInDb,
    uploadRoutes.listMetadata(true),
  );
  app.get(
    "/upload-model-metadata",
    express.json(),
    middleware.filesValidator,
    middleware.filesQueryAugmenter,
    middleware.checkParamsExistInDb,

    uploadRoutes.listMetadata(true),
  );
  app.put("/visualizations/*s3key", express.json(), vizRoutes.putVisualization);
  app.put("/quality/:uuid", middleware.validateUuidParam, express.json(), qualityRoutes.putQualityReport);
  app.get(
    "/api/statistics",
    passport.authenticate(["basic", "cookie"], { session: false }),
    authorizator.verifyPermission(PermissionType.canGetStats),
    statsRoutes.getStatistics,
  );
  app.get(
    "/api/download/stats",
    passport.authenticate(["basic", "cookie"], { session: false }),
    authorizator.verifyPermission(PermissionType.canGetStats),
    statsDvasRoutes.downloadStats,
  );
  app.get(
    "/api/provision/stats",
    passport.authenticate(["basic", "cookie"], { session: false }),
    authorizator.verifyPermission(PermissionType.canGetStats),
    statsDvasRoutes.provisionStats,
  );

  app.delete(
    "/api/files/:uuid",
    middleware.validateUuidParam,
    passport.authenticate(["basic", "cookie"], { session: false }),
    authorizator.verifyPermission(PermissionType.canDelete),
    middleware.checkDeleteParams,
    fileRoutes.deleteFile,
  );
  app.delete(
    "/api/visualizations/:uuid",
    middleware.validateUuidParam,
    passport.authenticate(["basic", "cookie"], { session: false }),
    authorizator.verifyPermission(PermissionType.canDelete),
    vizRoutes.deleteVisualizations,
  );
  app.post(
    "/api/publications/",
    passport.authenticate(["basic", "cookie"], { session: false }),
    authorizator.verifyPermission(PermissionType.canAddPublication),
    express.json(),
    publicationRoutes.postPublication,
  );
  app.delete(
    "/api/publications/",
    passport.authenticate(["basic", "cookie"], { session: false }),
    authorizator.verifyPermission(PermissionType.canAddPublication),
    publicationRoutes.deletePublication,
  );
  app.get("/api/publications/", publicationRoutes.getPublications);

  // News routes
  app.post(
    "/api/news/",
    passport.authenticate(["basic", "cookie"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageNews),
    express.json(),
    newsRoutes.postNews,
  );
  app.get("/api/news/", middleware.optionalAuth, newsRoutes.getNews);
  app.get("/news.atom", newsRoutes.getNewsAtomFeed);
  app.get("/api/news/:slug", middleware.optionalAuth, newsRoutes.getNewsItemBySlug);
  app.delete(
    "/api/news/:slug",
    passport.authenticate(["basic", "cookie"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageNews),
    newsRoutes.deleteNewsItemBySlug,
  );
  app.put(
    "/api/news/:slug",
    passport.authenticate(["basic", "cookie"], { session: false }),
    authorizator.verifyPermission(PermissionType.canManageNews),
    express.json(),
    newsRoutes.updateNewsItemBySlug,
  );

  // Private UserAccount and Permission routes used by admin script.
  app.post("/user-accounts", express.json(), userAccountRoutes.validatePost, userAccountRoutes.postUserAccount);
  app.get("/user-accounts/:id", userAccountRoutes.getUserAccount);
  app.delete("/user-accounts/:id", userAccountRoutes.deleteUserAccount);
  app.put("/user-accounts/:id", express.json(), userAccountRoutes.validatePut, userAccountRoutes.putUserAccount);
  app.get("/user-accounts/", userAccountRoutes.getAllUserAccounts);
  app.post("/persons/", express.json(), siteRoutes.postPerson);
  app.get("/persons/orcid/:orcid", siteRoutes.personByOrcid);

  app.post(
    "/api/queue/publish",
    passport.authenticate(["basic", "cookie"], { session: false }),
    authorizator.verifyPermission(PermissionType.canPublishTask),
    express.json(),
    queueRoutes.publish,
  );
  app.put(
    "/api/queue/:id/priority",
    passport.authenticate(["basic", "cookie"], { session: false }),
    authorizator.verifyPermission(PermissionType.canPublishTask),
    express.json(),
    queueRoutes.setPriority,
  );
  app.post("/queue/receive", queueRoutes.receive);
  app.put("/queue/complete/:id", queueRoutes.complete);
  app.put("/queue/fail/:id", queueRoutes.fail);
  app.get(
    "/api/queue/",
    passport.authenticate(["basic", "cookie"], { session: false }),
    authorizator.verifyPermission(PermissionType.canPublishTask),
    queueRoutes.getQueue,
  );
  app.post(
    "/api/queue/batch",
    passport.authenticate(["basic", "cookie"], { session: false }),
    authorizator.verifyPermission(PermissionType.canPublishTask),
    express.json(),
    queueRoutes.submitBatch,
  );
  app.delete(
    "/api/queue/batch/:batchId",
    passport.authenticate(["basic", "cookie"], { session: false }),
    authorizator.verifyPermission(PermissionType.canPublishTask),
    queueRoutes.cancelBatch,
  );

  app.use(errorHandler);

  const server = http.createServer(app);

  // Disable request timeout to handle large uploads. This shouldn't be a
  // problem because we're running behind a reverse proxy.
  server.requestTimeout = 0;

  // Close sockets after some inactivity.
  server.timeout = 60_000;
  server.on("timeout", (socket) => socket.destroy());

  server.listen(port, () => console.log(`App listening on port ${port}!`));

  return new Promise((resolve, reject) => {
    process.on("SIGTERM", () => {
      console.log("SIGTERM signal received: closing HTTP server...");
      server.close(() => {
        console.log("HTTP server closed. Now closing InfluxDB connection...");
        metricsService.destroy().then(
          () => {
            console.log("InfluxDB connection closed. Now closing PostgreSQL connection...");
            AppDataSource.destroy().then(
              () => {
                console.log("PostgreSQL connection closed.");
                resolve();
              },
              (err) => {
                console.error("Failed to close PostgreSQL connection:", err);
                reject(err);
              },
            );
          },
          (err) => {
            console.error("Failed to close InfluxDB connection:", err);
            reject(err);
          },
        );
      });
    });
  });
}

createServer()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error("Fatal error:", err);
    process.exit(1);
  });
