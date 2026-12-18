import { RequestHandler, Request } from "express";

import { DataSource } from "typeorm";
import { isValidDate, toArray } from "../lib";
import { ParamsDictionary } from "express-serve-static-core";

type SimpleQuery = Record<string, string | string[] | undefined>;
type SimpleRequest = Request<ParamsDictionary, any, any, SimpleQuery>;
type SimpleRequestHandler = RequestHandler<ParamsDictionary, any, any, SimpleQuery>;

export class StatisticsDvasRoutes {
  constructor(dataSource: DataSource) {
    this.dataSource = dataSource;
  }

  readonly dataSource: DataSource;

  downloadStats: SimpleRequestHandler = async (req, res, next) => {
    const params: any[] = [];
    const fileJoins = [
      'JOIN product_variable ON file."productId" = product_variable."productId"',
      'JOIN site ON file."siteId" = site.id',
    ];
    const fileCond = ['product_variable."actrisName" IS NOT NULL'];

    this.parseDownloadDates(req.query.downloadDateFrom, req.query.downloadDateTo, fileCond, params);
    this.parseUserCountry(req.query.userCountry, fileCond, params);
    this.parseVariable(req.query.variable, fileCond, params);
    this.parseFacility(req.query.facility, req.query.dataCountry, fileCond, params);
    this.parseProductType(req.query.productType, fileCond);
    this.parseFramework(req.query.framework, fileCond);

    const fileJoin = fileJoins.join(" ");
    const fileWhere = fileCond.length > 0 ? " WHERE " + fileCond.join(" AND ") : "";

    let rows;
    if (req.query.dimensions === "yearMonth,downloads") {
      rows = await this.queryDownloads("yearMonth", `to_char("downloadDate", 'YYYY-MM')`, fileJoin, fileWhere, params);
    } else if (req.query.dimensions === "yearMonth,uniqueIps") {
      rows = await this.queryUniqueIps("yearMonth", `to_char("downloadDate", 'YYYY-MM')`, fileJoin, fileWhere, params);
    } else if (req.query.dimensions === "year,downloads") {
      rows = await this.queryDownloads("year", `to_char("downloadDate", 'YYYY')`, fileJoin, fileWhere, params);
    } else if (req.query.dimensions === "year,uniqueIps") {
      rows = await this.queryUniqueIps("year", `to_char("downloadDate", 'YYYY')`, fileJoin, fileWhere, params);
    } else if (req.query.dimensions === "userCountry,downloads") {
      rows = await this.queryDownloads("countryAlpha2", "file.country", fileJoin, fileWhere, params);
    } else if (req.query.dimensions === "userCountry,uniqueIps") {
      rows = await this.queryUniqueIps("countryAlpha2", `file.country`, fileJoin, fileWhere, params);
    } else {
      return next({ status: 400, errors: `Invalid dimensions: ${req.query.dimensions}` });
    }
    res.send(rows);
  };

  private async queryDownloads(column: string, expr: string, fileJoin: string, fileWhere: string, params: any[]) {
    const query = `SELECT ${expr} AS "${column}", SUM(downloads) / 300.0 AS "variableYears"
                   FROM download_stats file ${fileJoin}${fileWhere}
                   GROUP BY "${column}"
                   ORDER BY "${column}"`;
    const rows = await this.dataSource.query(query, params);
    rows.forEach((row: any) => {
      row.variableYears = parseFloat(row.variableYears);
    });
    return rows;
  }

  private async queryUniqueIps(column: string, expr: string, fileJoin: string, fileWhere: string, params: any[]) {
    const query = `SELECT "${column}", COUNT(*) AS "uniqueIps"
                   FROM (SELECT DISTINCT ${expr} AS "${column}", ip
                         FROM download_stats file
                         ${fileJoin}${fileWhere}) t
                   GROUP BY "${column}"
                   ORDER BY "${column}"`;
    const rows = await this.dataSource.query(query, params);
    rows.forEach((row: any) => {
      row.uniqueIps = parseInt(row.uniqueIps);
    });
    return rows;
  }

  provisionStats: SimpleRequestHandler = async (req, res, next) => {
    const params: any[] = [];

    const selectData = 'SUM("coverage") / 300.0 AS "variableYears"';

    let select, group, order;
    if (req.query.dimensions === "yearMonth,curationRate") {
      select = `SELECT to_char("createdAt", 'YYYY-MM') AS "yearMonth", ${selectData}`;
      group = 'GROUP BY "yearMonth"';
      order = 'ORDER BY "yearMonth"';
    } else if (req.query.dimensions === "year,curationRate") {
      select = `SELECT to_char("createdAt", 'YYYY') AS year, ${selectData}`;
      group = "GROUP BY year";
      order = "ORDER BY year";
    } else {
      return next({ status: 400, errors: `Invalid dimensions: ${req.query.dimensions}` });
    }

    const fileJoins = [
      'JOIN product_variable ON file."productId" = product_variable."productId"',
      'JOIN site ON file."siteId" = site.id',
    ];
    const fileCond = ['product_variable."actrisName" IS NOT NULL'];

    this.parseProvisionDates(req.query.provisionDateFrom, req.query.provisionDateTo, fileCond, params);
    this.parseVariable(req.query.variable, fileCond, params);
    this.parseFacility(req.query.facility, req.query.dataCountry, fileCond, params);
    this.parseProductType(req.query.productType, fileCond);
    this.parseFramework(req.query.framework, fileCond);

    const fileSelect = `file."createdAt", COALESCE(file.coverage, 1) AS coverage`;
    const fileJoin = fileJoins.join(" ");
    const fileWhere = fileCond.length > 0 ? " WHERE " + fileCond.join(" AND ") : "";

    const query = `${select}
      FROM (SELECT ${fileSelect}
            FROM search_file
            JOIN regular_file file ON search_file.uuid = file.uuid
            ${fileJoin}${fileWhere}
            UNION ALL
            SELECT ${fileSelect}
            FROM search_file
            JOIN model_file file ON search_file.uuid = file.uuid
            ${fileJoin}${fileWhere}) any_file
      ${group}
      ${order}`;

    const rows = await this.dataSource.query(query, params);
    rows.forEach((row: any) => {
      row.variableYears = parseFloat(row.variableYears);
    });
    res.send(rows);
  };

  private parseDownloadDates(
    downloadDateFrom: string | string[] | undefined,
    downloadDateTo: string | string[] | undefined,
    where: string[],
    parameters: any[],
  ) {
    if (downloadDateFrom) {
      if (typeof downloadDateFrom !== "string" || !isValidDate(downloadDateFrom)) {
        throw { status: 400, errors: "Invalid downloadDateFrom" };
      }
      parameters.push(downloadDateFrom.slice(0, 8) + "01");
      where.push(`file."downloadDate" >= $${parameters.length}::date`);
    }
    if (downloadDateTo) {
      if (typeof downloadDateTo !== "string" || !isValidDate(downloadDateTo)) {
        throw { status: 400, errors: "Invalid downloadDateTo" };
      }
      parameters.push(downloadDateTo.slice(0, 8) + "01");
      where.push(`file."downloadDate" <= $${parameters.length}::date`);
    }
  }

  private parseProvisionDates(
    provisionDateFrom: string | string[] | undefined,
    provisionDateTo: string | string[] | undefined,
    where: string[],
    params: any[],
  ) {
    if (provisionDateFrom) {
      if (typeof provisionDateFrom !== "string" || !isValidDate(provisionDateFrom)) {
        throw { status: 400, errors: "Invalid provisionDateFrom" };
      }
      params.push(provisionDateFrom);
      where.push(`file."createdAt" >= $${params.length}::date`);
    }
    if (provisionDateTo) {
      if (typeof provisionDateTo !== "string" || !isValidDate(provisionDateTo)) {
        throw { status: 400, errors: "Invalid provisionDateTo" };
      }
      params.push(provisionDateTo);
      where.push(`file."createdAt" <= $${params.length}::date`);
    }
  }

  private parseVariable(variable: string | string[] | undefined, where: string[], params: any[]) {
    if (!variable) return;
    params.push(toArray(variable));
    where.push(`product_variable."actrisName" = ANY ($${params.length})`);
  }

  private parseFacility(
    facility: string | string[] | undefined,
    dataCountry: string | string[] | undefined,
    where: string[],
    params: any[],
  ) {
    if (facility && dataCountry) {
      throw { status: 400, errors: "facility and dataCountry cannot be used at the same time" };
    }
    if (facility || dataCountry) {
      if (facility) {
        params.push(toArray(facility));
        where.push(`site."dvasId" = ANY ($${params.length})`);
      }
      if (dataCountry) {
        params.push(toArray(dataCountry));
        where.push(`site."countryCode" = ANY ($${params.length})`);
      }
    }
  }

  private parseUserCountry(userCountry: string | string[] | undefined, where: string[], params: any[]) {
    if (!userCountry) return;
    params.push(toArray(userCountry));
    where.push(`file."country" = ANY ($${params.length})`);
  }

  private parseProductType(productType: string | string[] | undefined, where: string[]) {
    if (!productType) return;
    const productTypes = toArray(productType);
    for (const type of productTypes) {
      if (!["observation", "model"].includes(type)) {
        throw { status: 400, errors: `Invalid productType: ${type}` };
      }
    }
    if (productTypes.includes("model") && !productTypes.includes("observation")) {
      where.push(`file."productId" = 'model'`);
    } else if (!productTypes.includes("model") && productTypes.includes("observation")) {
      where.push(`file."productId" != 'model'`);
    }
  }

  private parseFramework(framework: string | string[] | undefined, where: string[]) {
    if (!framework) return;
    const frameworks = toArray(framework);
    for (const framework of frameworks) {
      if (!["ACTRIS", "CLOUDNET", "RI-URBANS"].includes(framework)) {
        throw { status: 400, errors: `Invalid framework: ${framework}` };
      }
    }
    const cond = [];
    if (frameworks.includes("ACTRIS")) {
      cond.push('site."actrisId" IS NOT NULL');
    }
    if (frameworks.includes("CLOUDNET")) {
      cond.push("site.type && ARRAY['cloudnet', 'campaign']");
    }
    if (frameworks.includes("RI-URBANS")) {
      cond.push("site.type && ARRAY['ri-urbans']");
    }
    where.push("(" + cond.join(" OR ") + ")");
  }
}
