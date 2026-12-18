import axios from "axios";

import { backendPublicUrl, cleanRepos, genResponse, loadFixture, str2base64 } from "../../lib";
import { DataSource, Repository } from "typeorm";
import { Download, ObjectType } from "../../../src/entity/Download";
import { initUsersAndPermissions } from "../../lib/userAccountAndPermissions";
import { AppDataSource } from "../../../src/data-source";
import { describe, expect, it, beforeAll, afterAll } from "@jest/globals";

let dataSource: DataSource;
let downloadRepo: Repository<Download>;

interface DownloadParams {
  dimensions: string;
  downloadDateFrom?: string;
  downloadDateTo?: string;
  userCountry?: string;
  variable?: string;
  facility?: string;
  dataCountry?: string;
  productType?: string;
  framework?: string;
}

interface ProvisionParams {
  dimensions: string;
  provisionDateFrom?: string;
  provisionDateTo?: string;
  variable?: string;
  facility?: string;
  dataCountry?: string;
  productType?: string;
  framework?: string;
}

const authHeaders = { authorization: `Basic ${str2base64("bob:bobs_pass")}` };

function doDownloadRequest(params: DownloadParams, headers: any = authHeaders) {
  return axios.get(`${backendPublicUrl}download/stats`, { params, headers });
}

function doProvisionRequest(params: ProvisionParams, headers: any = authHeaders) {
  return axios.get(`${backendPublicUrl}provision/stats`, { params, headers });
}

const getDownloadStats = async (params: DownloadParams) => (await doDownloadRequest(params)).data;
const getProvisionStats = async (params: ProvisionParams) => (await doProvisionRequest(params)).data;

describe("DVAS statistics routes", () => {
  beforeAll(async () => {
    dataSource = await AppDataSource.initialize();
    await cleanRepos(dataSource);
    await loadFixture(dataSource, "0-model_citation");
    await loadFixture(dataSource, "0-regular_citation");
    await loadFixture(dataSource, "0-software");
    await loadFixture(dataSource, "1-site");
    await loadFixture(dataSource, "1-product");
    await loadFixture(dataSource, "1-model");
    await loadFixture(dataSource, "2-instrument");
    await loadFixture(dataSource, "3-product_variable");
    await loadFixture(dataSource, "3-instrument_info");
    await loadFixture(dataSource, "5-model_file");
    await loadFixture(dataSource, "5-regular_file");
    await loadFixture(dataSource, "5-search_file");
    await loadFixture(dataSource, "6-collection");
    await initUsersAndPermissions();
    downloadRepo = dataSource.getRepository(Download);
    // 181 days of Mace Head classification downloads (1 actrisName variable).
    await downloadRepo.save(
      Array.from(
        { length: 181 },
        (_, day) =>
          new Download(
            ObjectType.Product,
            "bde7a35f-03aa-4bff-acfb-b4974ea9f217",
            "1.1.1.1",
            "FI",
            new Date(2022, 0, day + 1),
          ),
      ),
    );
    // 181 days of Hyytiälä radar downloads (2 actrisName variables).
    await downloadRepo.save(
      Array.from(
        { length: 181 },
        (_, day) =>
          new Download(
            ObjectType.Product,
            "d21d6a9b-6804-4465-a026-74ec429fe17d",
            "1.1.1.2",
            "NO",
            new Date(2022, 0, day + 1),
          ),
      ),
    );
    // 184 days of collection downloads containing one radar file (2 variables)
    // and one model file (1 variable).
    await downloadRepo.save(
      Array.from(
        { length: 184 },
        (_, day) =>
          new Download(
            ObjectType.Collection,
            "48092c00-161d-4ca2-a29d-628cf8e960f6",
            "1.1.1.3",
            "SE",
            new Date(2022, 0, 182 + day),
          ),
      ),
    );
    await dataSource.query("REFRESH MATERIALIZED VIEW download_stats");
  });

  afterAll(async () => await dataSource.destroy());

  describe("GET /api/download/stats", () => {
    it("fails without authentication", () =>
      expect(doDownloadRequest({ dimensions: "yearMonth,downloads" }, null)).rejects.toMatchObject({
        response: { status: 401 },
      }));

    it("fails with invalid dimensions", () =>
      expect(getDownloadStats({ dimensions: "invalid" })).rejects.toMatchObject(
        genResponse(400, {
          status: 400,
          errors: "Invalid dimensions: invalid",
        }),
      ));

    it("fails with missing dimensions", () =>
      expect(getDownloadStats({ dimensions: undefined as any })).rejects.toMatchObject(
        genResponse(400, {
          status: 400,
          errors: "Invalid dimensions: undefined",
        }),
      ));

    it("fails with unsupported dimensions combination", () =>
      expect(getDownloadStats({ dimensions: "product,downloads" })).rejects.toMatchObject(
        genResponse(400, {
          status: 400,
          errors: "Invalid dimensions: product,downloads",
        }),
      ));

    it("fails with invalid downloadDateFrom", () =>
      expect(
        getDownloadStats({
          dimensions: "yearMonth,downloads",
          downloadDateFrom: "not-a-date",
        }),
      ).rejects.toMatchObject(genResponse(400, { status: 400, errors: "Invalid downloadDateFrom" })));

    it("fails with invalid downloadDateTo", () =>
      expect(
        getDownloadStats({
          dimensions: "yearMonth,downloads",
          downloadDateTo: "2022-13-01",
        }),
      ).rejects.toMatchObject(genResponse(400, { status: 400, errors: "Invalid downloadDateTo" })));

    it("fails when facility and dataCountry are both given", () =>
      expect(
        getDownloadStats({
          dimensions: "yearMonth,downloads",
          facility: "mchd",
          dataCountry: "IE",
        }),
      ).rejects.toMatchObject(
        genResponse(400, {
          status: 400,
          errors: "facility and dataCountry cannot be used at the same time",
        }),
      ));

    it("fails with invalid productType", () =>
      expect(
        getDownloadStats({
          dimensions: "yearMonth,downloads",
          productType: "invalid",
        }),
      ).rejects.toMatchObject(
        genResponse(400, {
          status: 400,
          errors: "Invalid productType: invalid",
        }),
      ));

    it("fails with invalid framework", () =>
      expect(
        getDownloadStats({
          dimensions: "yearMonth,downloads",
          framework: "INVALID",
        }),
      ).rejects.toMatchObject(
        genResponse(400, {
          status: 400,
          errors: "Invalid framework: INVALID",
        }),
      ));

    it("calculates variable years by yearMonth", () =>
      expect(getDownloadStats({ dimensions: "yearMonth,downloads" })).resolves.toMatchObject([
        {
          yearMonth: "2022-01",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-02",
          variableYears: expect.closeTo((3 * 28) / 300, 10),
        },
        {
          yearMonth: "2022-03",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-04",
          variableYears: expect.closeTo((3 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-05",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-06",
          variableYears: expect.closeTo((3 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-07",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-08",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-09",
          variableYears: expect.closeTo((3 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-10",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-11",
          variableYears: expect.closeTo((3 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-12",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
      ]));

    it("calculates unique IPs by yearMonth", () =>
      expect(getDownloadStats({ dimensions: "yearMonth,uniqueIps" })).resolves.toMatchObject([
        { yearMonth: "2022-01", uniqueIps: 2 },
        { yearMonth: "2022-02", uniqueIps: 2 },
        { yearMonth: "2022-03", uniqueIps: 2 },
        { yearMonth: "2022-04", uniqueIps: 2 },
        { yearMonth: "2022-05", uniqueIps: 2 },
        { yearMonth: "2022-06", uniqueIps: 2 },
        { yearMonth: "2022-07", uniqueIps: 1 },
        { yearMonth: "2022-08", uniqueIps: 1 },
        { yearMonth: "2022-09", uniqueIps: 1 },
        { yearMonth: "2022-10", uniqueIps: 1 },
        { yearMonth: "2022-11", uniqueIps: 1 },
        { yearMonth: "2022-12", uniqueIps: 1 },
      ]));

    it("calculates variable years by year", () =>
      expect(getDownloadStats({ dimensions: "year,downloads" })).resolves.toMatchObject([
        { year: "2022", variableYears: expect.closeTo((3 * 365) / 300, 10) },
      ]));

    it("calculates unique IPs by year", () =>
      expect(getDownloadStats({ dimensions: "year,uniqueIps" })).resolves.toMatchObject([
        { year: "2022", uniqueIps: 3 },
      ]));

    it("calculates variable years by userCountry", () =>
      expect(getDownloadStats({ dimensions: "userCountry,downloads" })).resolves.toMatchObject([
        {
          countryAlpha2: "FI",
          variableYears: expect.closeTo((1 * 181) / 300, 10),
        },
        {
          countryAlpha2: "NO",
          variableYears: expect.closeTo((2 * 181) / 300, 10),
        },
        {
          countryAlpha2: "SE",
          variableYears: expect.closeTo((3 * 184) / 300, 10),
        },
      ]));

    it("calculates unique IPs by userCountry", () =>
      expect(getDownloadStats({ dimensions: "userCountry,uniqueIps" })).resolves.toMatchObject([
        { countryAlpha2: "FI", uniqueIps: 1 },
        { countryAlpha2: "NO", uniqueIps: 1 },
        { countryAlpha2: "SE", uniqueIps: 1 },
      ]));

    it("filters by downloadDateFrom", () =>
      expect(
        getDownloadStats({
          dimensions: "yearMonth,downloads",
          downloadDateFrom: "2022-07-01",
        }),
      ).resolves.toMatchObject([
        {
          yearMonth: "2022-07",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-08",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-09",
          variableYears: expect.closeTo((3 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-10",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-11",
          variableYears: expect.closeTo((3 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-12",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
      ]));

    it("filters by downloadDateTo", () =>
      expect(
        getDownloadStats({
          dimensions: "yearMonth,downloads",
          downloadDateTo: "2022-07-01",
        }),
      ).resolves.toMatchObject([
        {
          yearMonth: "2022-01",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-02",
          variableYears: expect.closeTo((3 * 28) / 300, 10),
        },
        {
          yearMonth: "2022-03",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-04",
          variableYears: expect.closeTo((3 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-05",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-06",
          variableYears: expect.closeTo((3 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-07",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
      ]));

    it("filters between download dates", () =>
      expect(
        getDownloadStats({
          dimensions: "yearMonth,downloads",
          downloadDateFrom: "2022-03-01",
          downloadDateTo: "2022-10-01",
        }),
      ).resolves.toMatchObject([
        {
          yearMonth: "2022-03",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-04",
          variableYears: expect.closeTo((3 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-05",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-06",
          variableYears: expect.closeTo((3 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-07",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-08",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-09",
          variableYears: expect.closeTo((3 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-10",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
      ]));

    it("filters by userCountry", () =>
      expect(
        getDownloadStats({
          dimensions: "yearMonth,downloads",
          userCountry: "FI",
        }),
      ).resolves.toMatchObject([
        {
          yearMonth: "2022-01",
          variableYears: expect.closeTo((1 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-02",
          variableYears: expect.closeTo((1 * 28) / 300, 10),
        },
        {
          yearMonth: "2022-03",
          variableYears: expect.closeTo((1 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-04",
          variableYears: expect.closeTo((1 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-05",
          variableYears: expect.closeTo((1 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-06",
          variableYears: expect.closeTo((1 * 30) / 300, 10),
        },
      ]));

    it("returns empty array for non-existing userCountry", () =>
      expect(
        getDownloadStats({
          dimensions: "yearMonth,downloads",
          userCountry: "XX",
        }),
      ).resolves.toEqual([]));

    it("filters by variable", () =>
      expect(
        getDownloadStats({
          dimensions: "year,downloads",
          variable: "radar velocity",
        }),
      ).resolves.toMatchObject([{ year: "2022", variableYears: expect.closeTo((1 * 365) / 300, 10) }]));

    it("filters by variable with no matching downloads", () =>
      expect(
        getDownloadStats({
          dimensions: "year,downloads",
          variable: "hydrometeor type classification",
          downloadDateFrom: "2022-07-01",
        }),
      ).resolves.toEqual([]));

    it("returns empty array for non-existing variable", () =>
      expect(
        getDownloadStats({
          dimensions: "year,downloads",
          variable: "nonexistent",
        }),
      ).resolves.toEqual([]));

    it("filters by facility (DVAS id)", () =>
      expect(getDownloadStats({ dimensions: "year,downloads", facility: "mchd" })).resolves.toMatchObject([
        {
          year: "2022",
          variableYears: expect.closeTo((1 * 181 + 1 * 184) / 300, 10),
        },
      ]));

    it("returns empty array for non-existing facility", () =>
      expect(
        getDownloadStats({
          dimensions: "year,downloads",
          facility: "nonexistent",
        }),
      ).resolves.toEqual([]));

    it("filters by dataCountry matching hyytiala", () =>
      expect(getDownloadStats({ dimensions: "year,downloads", dataCountry: "FI" })).resolves.toMatchObject([
        { year: "2022", variableYears: expect.closeTo((2 * 365) / 300, 10) },
      ]));

    it("filters by dataCountry matching mace-head", () =>
      expect(getDownloadStats({ dimensions: "year,downloads", dataCountry: "IE" })).resolves.toMatchObject([
        {
          year: "2022",
          variableYears: expect.closeTo((1 * 181 + 1 * 184) / 300, 10),
        },
      ]));

    it("returns empty array for non-existing dataCountry", () =>
      expect(getDownloadStats({ dimensions: "year,downloads", dataCountry: "XX" })).resolves.toEqual([]));

    it("filters by productType observation", () =>
      expect(
        getDownloadStats({
          dimensions: "yearMonth,downloads",
          productType: "observation",
        }),
      ).resolves.toMatchObject([
        {
          yearMonth: "2022-01",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-02",
          variableYears: expect.closeTo((3 * 28) / 300, 10),
        },
        {
          yearMonth: "2022-03",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-04",
          variableYears: expect.closeTo((3 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-05",
          variableYears: expect.closeTo((3 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-06",
          variableYears: expect.closeTo((3 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-07",
          variableYears: expect.closeTo((2 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-08",
          variableYears: expect.closeTo((2 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-09",
          variableYears: expect.closeTo((2 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-10",
          variableYears: expect.closeTo((2 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-11",
          variableYears: expect.closeTo((2 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-12",
          variableYears: expect.closeTo((2 * 31) / 300, 10),
        },
      ]));

    it("filters by productType model", () =>
      expect(
        getDownloadStats({
          dimensions: "yearMonth,downloads",
          productType: "model",
        }),
      ).resolves.toMatchObject([
        {
          yearMonth: "2022-07",
          variableYears: expect.closeTo((1 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-08",
          variableYears: expect.closeTo((1 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-09",
          variableYears: expect.closeTo((1 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-10",
          variableYears: expect.closeTo((1 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-11",
          variableYears: expect.closeTo((1 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-12",
          variableYears: expect.closeTo((1 * 31) / 300, 10),
        },
      ]));

    it("filters by framework ACTRIS", () =>
      expect(getDownloadStats({ dimensions: "year,downloads", framework: "ACTRIS" })).resolves.toMatchObject([
        { year: "2022", variableYears: expect.closeTo((2 * 365) / 300, 10) },
      ]));

    it("filters by framework ACTRIS by yearMonth", () =>
      expect(
        getDownloadStats({
          dimensions: "yearMonth,downloads",
          framework: "ACTRIS",
        }),
      ).resolves.toMatchObject([
        {
          yearMonth: "2022-01",
          variableYears: expect.closeTo((2 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-02",
          variableYears: expect.closeTo((2 * 28) / 300, 10),
        },
        {
          yearMonth: "2022-03",
          variableYears: expect.closeTo((2 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-04",
          variableYears: expect.closeTo((2 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-05",
          variableYears: expect.closeTo((2 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-06",
          variableYears: expect.closeTo((2 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-07",
          variableYears: expect.closeTo((2 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-08",
          variableYears: expect.closeTo((2 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-09",
          variableYears: expect.closeTo((2 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-10",
          variableYears: expect.closeTo((2 * 31) / 300, 10),
        },
        {
          yearMonth: "2022-11",
          variableYears: expect.closeTo((2 * 30) / 300, 10),
        },
        {
          yearMonth: "2022-12",
          variableYears: expect.closeTo((2 * 31) / 300, 10),
        },
      ]));

    it("returns data for CLOUDNET framework", async () => {
      const stats = await getDownloadStats({
        dimensions: "year,downloads",
        framework: "CLOUDNET",
      });
      expect(stats.length).toBeGreaterThan(0);
    });
  });

  describe("GET /api/provision/stats", () => {
    it("fails without authentication", () =>
      expect(doProvisionRequest({ dimensions: "yearMonth,curationRate" }, null)).rejects.toMatchObject({
        response: { status: 401 },
      }));

    it("fails with invalid dimensions", () =>
      expect(getProvisionStats({ dimensions: "invalid" })).rejects.toMatchObject(
        genResponse(400, {
          status: 400,
          errors: "Invalid dimensions: invalid",
        }),
      ));

    it("fails with missing dimensions", () =>
      expect(getProvisionStats({ dimensions: undefined as any })).rejects.toMatchObject(
        genResponse(400, {
          status: 400,
          errors: "Invalid dimensions: undefined",
        }),
      ));

    it("fails with unsupported dimensions combination", () =>
      expect(getProvisionStats({ dimensions: "yearMonth,downloads" })).rejects.toMatchObject(
        genResponse(400, {
          status: 400,
          errors: "Invalid dimensions: yearMonth,downloads",
        }),
      ));

    it("fails with invalid provisionDateFrom", () =>
      expect(
        getProvisionStats({
          dimensions: "yearMonth,curationRate",
          provisionDateFrom: "bad-date",
        }),
      ).rejects.toMatchObject(
        genResponse(400, {
          status: 400,
          errors: "Invalid provisionDateFrom",
        }),
      ));

    it("fails with invalid provisionDateTo", () =>
      expect(
        getProvisionStats({
          dimensions: "yearMonth,curationRate",
          provisionDateTo: "2022-13-01",
        }),
      ).rejects.toMatchObject(
        genResponse(400, {
          status: 400,
          errors: "Invalid provisionDateTo",
        }),
      ));

    it("fails when facility and dataCountry are both given", () =>
      expect(
        getProvisionStats({
          dimensions: "yearMonth,curationRate",
          facility: "mchd",
          dataCountry: "IE",
        }),
      ).rejects.toMatchObject(
        genResponse(400, {
          status: 400,
          errors: "facility and dataCountry cannot be used at the same time",
        }),
      ));

    it("fails with invalid productType", () =>
      expect(
        getProvisionStats({
          dimensions: "yearMonth,curationRate",
          productType: "invalid",
        }),
      ).rejects.toMatchObject(
        genResponse(400, {
          status: 400,
          errors: "Invalid productType: invalid",
        }),
      ));

    it("fails with invalid framework", () =>
      expect(
        getProvisionStats({
          dimensions: "yearMonth,curationRate",
          framework: "INVALID",
        }),
      ).rejects.toMatchObject(
        genResponse(400, {
          status: 400,
          errors: "Invalid framework: INVALID",
        }),
      ));

    it("calculates curation rate by yearMonth", () =>
      expect(getProvisionStats({ dimensions: "yearMonth,curationRate" })).resolves.toMatchObject([
        { yearMonth: "2020-02", variableYears: expect.closeTo(10 / 300, 10) },
        { yearMonth: "2020-04", variableYears: expect.closeTo(1 / 300, 10) },
        { yearMonth: "2021-02", variableYears: expect.closeTo(2 / 300, 10) },
      ]));

    it("calculates curation rate by year", () =>
      expect(getProvisionStats({ dimensions: "year,curationRate" })).resolves.toMatchObject([
        { year: "2020", variableYears: expect.closeTo(11 / 300, 10) },
        { year: "2021", variableYears: expect.closeTo(2 / 300, 10) },
      ]));

    it("filters by provisionDateFrom", () =>
      expect(
        getProvisionStats({
          dimensions: "yearMonth,curationRate",
          provisionDateFrom: "2020-03-01",
        }),
      ).resolves.toMatchObject([
        { yearMonth: "2020-04", variableYears: expect.closeTo(1 / 300, 10) },
        { yearMonth: "2021-02", variableYears: expect.closeTo(2 / 300, 10) },
      ]));

    it("filters by provisionDateTo", () =>
      expect(
        getProvisionStats({
          dimensions: "yearMonth,curationRate",
          provisionDateTo: "2020-12-31",
        }),
      ).resolves.toMatchObject([
        { yearMonth: "2020-02", variableYears: expect.closeTo(10 / 300, 10) },
        { yearMonth: "2020-04", variableYears: expect.closeTo(1 / 300, 10) },
      ]));

    it("filters between provision dates", () =>
      expect(
        getProvisionStats({
          dimensions: "yearMonth,curationRate",
          provisionDateFrom: "2020-02-20",
          provisionDateTo: "2020-12-31",
        }),
      ).resolves.toMatchObject([
        { yearMonth: "2020-02", variableYears: expect.closeTo(8 / 300, 10) },
        { yearMonth: "2020-04", variableYears: expect.closeTo(1 / 300, 10) },
      ]));

    it("filters by variable", () =>
      expect(
        getProvisionStats({
          dimensions: "year,curationRate",
          variable: "radar velocity",
        }),
      ).resolves.toMatchObject([
        { year: "2020", variableYears: expect.closeTo(2 / 300, 10) },
        { year: "2021", variableYears: expect.closeTo(1 / 300, 10) },
      ]));

    it("returns empty array for non-existing variable", () =>
      expect(
        getProvisionStats({
          dimensions: "year,curationRate",
          variable: "nonexistent",
        }),
      ).resolves.toEqual([]));

    it("filters by facility (DVAS id)", () =>
      expect(
        getProvisionStats({
          dimensions: "year,curationRate",
          facility: "mchd",
        }),
      ).resolves.toMatchObject([{ year: "2020", variableYears: expect.closeTo(4 / 300, 10) }]));

    it("returns empty array for non-existing facility", () =>
      expect(
        getProvisionStats({
          dimensions: "year,curationRate",
          facility: "nonexistent",
        }),
      ).resolves.toEqual([]));

    it("filters by dataCountry", () =>
      expect(
        getProvisionStats({
          dimensions: "year,curationRate",
          dataCountry: "IE",
        }),
      ).resolves.toMatchObject([{ year: "2020", variableYears: expect.closeTo(4 / 300, 10) }]));

    it("returns empty array for non-existing dataCountry", () =>
      expect(
        getProvisionStats({
          dimensions: "year,curationRate",
          dataCountry: "XX",
        }),
      ).resolves.toEqual([]));

    it("filters by productType observation", () =>
      expect(
        getProvisionStats({
          dimensions: "year,curationRate",
          productType: "observation",
        }),
      ).resolves.toMatchObject([
        { year: "2020", variableYears: expect.closeTo(7 / 300, 10) },
        { year: "2021", variableYears: expect.closeTo(2 / 300, 10) },
      ]));

    it("filters by productType model", () =>
      expect(
        getProvisionStats({
          dimensions: "year,curationRate",
          productType: "model",
        }),
      ).resolves.toMatchObject([{ year: "2020", variableYears: expect.closeTo(4 / 300, 10) }]));

    it("filters by framework ACTRIS", () =>
      expect(
        getProvisionStats({
          dimensions: "year,curationRate",
          framework: "ACTRIS",
        }),
      ).resolves.toMatchObject([
        { year: "2020", variableYears: expect.closeTo(6 / 300, 10) },
        { year: "2021", variableYears: expect.closeTo(2 / 300, 10) },
      ]));

    it("filters by framework ACTRIS by yearMonth", () =>
      expect(
        getProvisionStats({
          dimensions: "yearMonth,curationRate",
          framework: "ACTRIS",
        }),
      ).resolves.toMatchObject([
        { yearMonth: "2020-02", variableYears: expect.closeTo(6 / 300, 10) },
        { yearMonth: "2021-02", variableYears: expect.closeTo(2 / 300, 10) },
      ]));

    it("filters by framework CLOUDNET", async () => {
      const stats = await getProvisionStats({
        dimensions: "year,curationRate",
        framework: "CLOUDNET",
      });
      expect(stats.length).toBeGreaterThan(0);
    });

    it("returns empty array for framework RI-URBANS", () =>
      expect(
        getProvisionStats({
          dimensions: "year,curationRate",
          framework: "RI-URBANS",
        }),
      ).resolves.toEqual([]));
  });
});
