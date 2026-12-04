import axios from "axios";
import { DataSource } from "typeorm";
import { backendPublicUrl, genResponse, cleanRepos, loadFixture } from "../../lib";
import { UserAccount } from "../../../src/entity/UserAccount";
import { Permission, PermissionType } from "../../../src/entity/Permission";
import { AppDataSource } from "../../../src/data-source";
import { describe, expect, it, beforeAll, afterAll } from "@jest/globals";

let dataSource: DataSource;

const bucharestChm15k = "c43e9f54-c94d-45f7-8596-223b1c2b14c0";
const warsawHalo = "eb4b39e5-6bc8-40f0-92d2-43d31f224de6";
const unknownUuid = "00000000-0000-0000-0000-000000000000";
const locationsUrl = `${backendPublicUrl}instrument-pids/${bucharestChm15k}/locations`;
const otherLocationsUrl = `${backendPublicUrl}instrument-pids/${warsawHalo}/locations`;

const managerCreds = { username: "location-manager", password: "hunter2" };
const nopermCreds = { username: "location-noperm", password: "hunter2" };

async function createUser(creds: { username: string; password: string }, withPerm = true) {
  const user = new UserAccount();
  user.username = creds.username;
  user.setPassword(creds.password);
  await dataSource.getRepository(UserAccount).save(user);
  if (withPerm) {
    const perm = new Permission();
    perm.permission = PermissionType.canManageInstrumentLocations;
    perm.site = null;
    perm.model = null;
    perm.userAccounts = [user];
    await dataSource.getRepository(Permission).save(perm);
  }
}

async function listLocations(url = locationsUrl) {
  const res = await axios.get(url);
  return res.data as any[];
}

beforeAll(async () => {
  dataSource = await AppDataSource.initialize();
  await cleanRepos(dataSource);
  await loadFixture(dataSource, "0-model_citation");
  await loadFixture(dataSource, "0-regular_citation");
  await loadFixture(dataSource, "1-product");
  await loadFixture(dataSource, "1-site");
  await loadFixture(dataSource, "2-instrument");
  await loadFixture(dataSource, "3-instrument_info");
  await createUser(managerCreds);
  await createUser(nopermCreds, false);
});

afterAll(async () => {
  await dataSource.destroy();
});

describe("GET /api/instrument-pids/:uuid/locations", () => {
  it("returns empty list initially and is public", async () => {
    const res = await axios.get(locationsUrl);
    expect(res.status).toBe(200);
    expect(res.data).toEqual([]);
  });

  it("returns 404 for unknown instrument pid", async () => {
    await expect(axios.get(`${backendPublicUrl}instrument-pids/${unknownUuid}/locations`)).rejects.toMatchObject(
      genResponse(404, { status: 404, errors: ["No instrument PID match this id"] }),
    );
  });

  it("returns 404 for invalid uuid", async () => {
    await expect(axios.get(`${backendPublicUrl}instrument-pids/not-a-uuid/locations`)).rejects.toMatchObject(
      genResponse(404, { status: 404, errors: ["Not found: invalid UUID"] }),
    );
  });
});

describe("POST /api/instrument-pids/:uuid/locations", () => {
  const sitePayload = {
    siteId: "bucharest",
    startDate: "2024-01-01",
    stopDate: "2024-06-30",
    startTime: "08:00",
    stopTime: "18:30:00",
    description: "Routine operation",
    latitude: 44.348,
    longitude: 26.029,
    altitude: 93,
  };

  it("rejects without auth", async () => {
    await expect(axios.post(locationsUrl, sitePayload)).rejects.toMatchObject({ response: { status: 401 } });
  });

  it("rejects without permission", async () => {
    await expect(axios.post(locationsUrl, sitePayload, { auth: nopermCreds })).rejects.toMatchObject({
      response: { status: 401 },
    });
  });

  it("creates a location with siteId", async () => {
    const res = await axios.post(locationsUrl, sitePayload, { auth: managerCreds });
    expect(res.status).toBe(201);
    expect(res.data.id).toEqual(expect.any(Number));
    expect(res.data).not.toHaveProperty("siteId");
    expect(res.data).toMatchObject({
      site: { id: "bucharest", humanReadableName: "Bucharest" },
      siteName: null,
      description: "Routine operation",
      startDate: "2024-01-01",
      startTime: "08:00:00",
      stopDate: "2024-06-30",
      stopTime: "18:30:00",
      latitude: 44.348,
      longitude: 26.029,
      altitude: 93,
    });
  });

  it("creates a location with siteName", async () => {
    const res = await axios.post(
      locationsUrl,
      { siteName: "Field campaign", startDate: "2023-05-01" },
      { auth: managerCreds },
    );
    expect(res.status).toBe(201);
    expect(res.data).toMatchObject({
      site: null,
      siteName: "Field campaign",
      startDate: "2023-05-01",
      startTime: null,
      stopDate: null,
      stopTime: null,
      description: null,
      latitude: null,
      longitude: null,
      altitude: null,
    });
  });

  it("rejects when both siteId and siteName are defined", async () => {
    await expect(
      axios.post(
        locationsUrl,
        { siteId: "bucharest", siteName: "Nowhere", startDate: "2024-01-01" },
        { auth: managerCreds },
      ),
    ).rejects.toMatchObject(
      genResponse(400, {
        status: 400,
        errors: expect.arrayContaining(["siteId and siteName cannot both be defined"]),
      }),
    );
  });

  it("rejects when neither siteId nor siteName is defined", async () => {
    await expect(axios.post(locationsUrl, { startDate: "2024-01-01" }, { auth: managerCreds })).rejects.toMatchObject(
      genResponse(400, {
        status: 400,
        errors: expect.arrayContaining(["either siteId or siteName must be defined"]),
      }),
    );
  });

  it("rejects unknown site", async () => {
    await expect(
      axios.post(locationsUrl, { siteId: "nonexistent", startDate: "2024-01-01" }, { auth: managerCreds }),
    ).rejects.toMatchObject(genResponse(400, { status: 400, errors: ["Site not found"] }));
  });

  it("rejects missing startDate", async () => {
    await expect(axios.post(locationsUrl, { siteId: "bucharest" }, { auth: managerCreds })).rejects.toMatchObject(
      genResponse(400, { status: 400, errors: expect.arrayContaining(["startDate is required"]) }),
    );
  });

  it("rejects invalid dates", async () => {
    for (const startDate of ["2024-02-30", "2024-13-01", "not-a-date"]) {
      await expect(
        axios.post(locationsUrl, { siteId: "bucharest", startDate }, { auth: managerCreds }),
      ).rejects.toMatchObject({ response: { status: 400 } });
    }
  });

  it("rejects stopDate before startDate", async () => {
    await expect(
      axios.post(
        locationsUrl,
        { siteId: "bucharest", startDate: "2024-06-01", stopDate: "2024-01-01" },
        { auth: managerCreds },
      ),
    ).rejects.toMatchObject(
      genResponse(400, {
        status: 400,
        errors: expect.arrayContaining(["stopDate must not be before startDate"]),
      }),
    );
  });

  it("rejects stopTime without stopDate", async () => {
    await expect(
      axios.post(
        locationsUrl,
        { siteId: "bucharest", startDate: "2024-01-01", stopTime: "10:00" },
        { auth: managerCreds },
      ),
    ).rejects.toMatchObject(
      genResponse(400, {
        status: 400,
        errors: expect.arrayContaining(["stopDate must be defined when stopTime is defined"]),
      }),
    );
  });

  it("rejects startTime without startDate", async () => {
    await expect(
      axios.post(locationsUrl, { siteId: "bucharest", startTime: "10:00" }, { auth: managerCreds }),
    ).rejects.toMatchObject(
      genResponse(400, {
        status: 400,
        errors: expect.arrayContaining(["startDate must be defined when startTime is defined"]),
      }),
    );
  });

  it("rejects invalid time format", async () => {
    await expect(
      axios.post(
        locationsUrl,
        { siteId: "bucharest", startDate: "2024-01-01", startTime: "25:00" },
        { auth: managerCreds },
      ),
    ).rejects.toMatchObject(
      genResponse(400, {
        status: 400,
        errors: expect.arrayContaining(["startTime must be in HH:MM or HH:MM:SS format"]),
      }),
    );
  });

  it("rejects non-numeric coordinates and non-integer altitude", async () => {
    await expect(
      axios.post(
        locationsUrl,
        { siteId: "bucharest", startDate: "2024-01-01", latitude: "north" },
        { auth: managerCreds },
      ),
    ).rejects.toMatchObject(
      genResponse(400, { status: 400, errors: expect.arrayContaining(["latitude must be a number"]) }),
    );
    await expect(
      axios.post(
        locationsUrl,
        { siteId: "bucharest", startDate: "2024-01-01", altitude: 93.5 },
        { auth: managerCreds },
      ),
    ).rejects.toMatchObject(
      genResponse(400, { status: 400, errors: expect.arrayContaining(["altitude must be an integer"]) }),
    );
  });

  it("rejects non-string date and time values", async () => {
    const badPayloads = [
      { siteId: 123, startDate: "2024-01-01" },
      { siteName: ["Field campaign"], startDate: "2024-01-01" },
      { siteId: "bucharest", startDate: 20240101 },
      { siteId: "bucharest", startDate: "2024-01-01", startTime: 800 },
      { siteId: "bucharest", startDate: "2024-01-01", stopDate: true },
      { siteId: "bucharest", startDate: "2024-01-01", stopTime: {} },
    ];
    for (const payload of badPayloads) {
      await expect(axios.post(locationsUrl, payload, { auth: managerCreds })).rejects.toMatchObject(
        genResponse(400, { status: 400, errors: ["Location text fields must be strings or null"] }),
      );
    }
  });

  it("rejects stopTime before startTime on the same date", async () => {
    await expect(
      axios.post(
        locationsUrl,
        {
          siteId: "bucharest",
          startDate: "2024-03-10",
          stopDate: "2024-03-10",
          startTime: "12:00",
          stopTime: "11:59",
        },
        { auth: managerCreds },
      ),
    ).rejects.toMatchObject(
      genResponse(400, {
        status: 400,
        errors: expect.arrayContaining(["stopTime must not be before startTime on the same date"]),
      }),
    );
    // HH:MM is compared as HH:MM:00 against HH:MM:SS
    await expect(
      axios.post(
        locationsUrl,
        {
          siteId: "bucharest",
          startDate: "2024-03-10",
          stopDate: "2024-03-10",
          startTime: "12:00:30",
          stopTime: "12:00",
        },
        { auth: managerCreds },
      ),
    ).rejects.toMatchObject(
      genResponse(400, {
        status: 400,
        errors: expect.arrayContaining(["stopTime must not be before startTime on the same date"]),
      }),
    );
  });

  it("accepts equal times on the same date and reversed times across dates", async () => {
    const sameDay = await axios.post(
      locationsUrl,
      { siteId: "bucharest", startDate: "2024-03-10", stopDate: "2024-03-10", startTime: "08:00", stopTime: "08:00" },
      { auth: managerCreds },
    );
    expect(sameDay.status).toBe(201);
    await axios.delete(`${locationsUrl}/${sameDay.data.id}`, { auth: managerCreds });

    const acrossDays = await axios.post(
      locationsUrl,
      { siteId: "bucharest", startDate: "2024-03-10", startTime: "23:00", stopDate: "2024-03-11", stopTime: "01:00" },
      { auth: managerCreds },
    );
    expect(acrossDays.status).toBe(201);
    await axios.delete(`${locationsUrl}/${acrossDays.data.id}`, { auth: managerCreds });
  });

  it("rejects out-of-range latitude and longitude", async () => {
    await expect(
      axios.post(locationsUrl, { siteId: "bucharest", startDate: "2024-01-01", latitude: 91 }, { auth: managerCreds }),
    ).rejects.toMatchObject(
      genResponse(400, { status: 400, errors: expect.arrayContaining(["latitude must be between -90 and 90"]) }),
    );
    await expect(
      axios.post(
        locationsUrl,
        { siteId: "bucharest", startDate: "2024-01-01", latitude: -90.5 },
        { auth: managerCreds },
      ),
    ).rejects.toMatchObject(
      genResponse(400, { status: 400, errors: expect.arrayContaining(["latitude must be between -90 and 90"]) }),
    );
    await expect(
      axios.post(
        locationsUrl,
        { siteId: "bucharest", startDate: "2024-01-01", longitude: 180.5 },
        { auth: managerCreds },
      ),
    ).rejects.toMatchObject(
      genResponse(400, { status: 400, errors: expect.arrayContaining(["longitude must be between -180 and 180"]) }),
    );
    await expect(
      axios.post(
        locationsUrl,
        { siteId: "bucharest", startDate: "2024-01-01", longitude: -181 },
        { auth: managerCreds },
      ),
    ).rejects.toMatchObject(
      genResponse(400, { status: 400, errors: expect.arrayContaining(["longitude must be between -180 and 180"]) }),
    );
  });

  it("accepts boundary latitude and longitude values", async () => {
    for (const coords of [
      { latitude: 90, longitude: 180 },
      { latitude: -90, longitude: -180 },
    ]) {
      const res = await axios.post(
        locationsUrl,
        { siteName: "Boundary check", startDate: "2024-01-01", ...coords },
        { auth: managerCreds },
      );
      expect(res.status).toBe(201);
      expect(res.data).toMatchObject(coords);
      await axios.delete(`${locationsUrl}/${res.data.id}`, { auth: managerCreds });
    }
  });

  it("returns 404 for unknown instrument pid", async () => {
    await expect(
      axios.post(
        `${backendPublicUrl}instrument-pids/${unknownUuid}/locations`,
        { siteId: "bucharest", startDate: "2024-01-01" },
        { auth: managerCreds },
      ),
    ).rejects.toMatchObject(genResponse(404, { status: 404, errors: ["No instrument PID match this id"] }));
  });
});

describe("GET /api/instrument-pids/:uuid/locations (after creation)", () => {
  it("lists locations ordered by startDate descending", async () => {
    const locations = await listLocations();
    expect(locations).toHaveLength(2);
    expect(locations[0]).toMatchObject({ site: { id: "bucharest" }, startDate: "2024-01-01" });
    expect(locations[1]).toMatchObject({
      site: null,
      siteName: "Field campaign",
      startDate: "2023-05-01",
    });
  });

  it("does not list locations of other instruments", async () => {
    expect(await listLocations(otherLocationsUrl)).toEqual([]);
  });
});

describe("GET /api/instrument-pids/:uuid/locations?site=", () => {
  // State here: location A (siteId bucharest, 2024-01-01..2024-06-30) and
  // location B (siteName "Field campaign", from 2023-05-01, no siteId).
  it("returns only locations with the given siteId", async () => {
    const res = await axios.get(locationsUrl, { params: { site: "bucharest" } });
    expect(res.status).toBe(200);
    expect(res.data).toHaveLength(1);
    expect(res.data[0]).toMatchObject({ site: { id: "bucharest" }, startDate: "2024-01-01" });
  });

  it("excludes siteName-only locations when filtering by site", async () => {
    const res = await axios.get(locationsUrl, { params: { site: "bucharest" } });
    expect(res.data.find((l: any) => l.siteName === "Field campaign")).toBeUndefined();
  });

  it("returns an empty list for a site without locations", async () => {
    const res = await axios.get(locationsUrl, { params: { site: "hyytiala" } });
    expect(res.status).toBe(200);
    expect(res.data).toEqual([]);
  });

  it("returns 400 for unknown site", async () => {
    await expect(axios.get(locationsUrl, { params: { site: "nonexistent" } })).rejects.toMatchObject(
      genResponse(400, { status: 400, errors: ["Invalid site: nonexistent"] }),
    );
  });

  it("rejects multiple site values", async () => {
    await expect(axios.get(locationsUrl, { params: { site: ["bucharest", "hyytiala"] } })).rejects.toMatchObject(
      genResponse(400, { status: 400, errors: ["site must be a single site id"] }),
    );
  });

  it("combines with the date filter", async () => {
    const res = await axios.get(locationsUrl, { params: { site: "bucharest", date: "2024-03-15" } });
    expect(res.data).toHaveLength(1);
    expect(res.data[0]).toMatchObject({ site: { id: "bucharest" }, startDate: "2024-01-01" });
    const empty = await axios.get(locationsUrl, { params: { site: "bucharest", date: "2023-06-01" } });
    expect(empty.data).toEqual([]);
  });

  it("applies to other instruments as well", async () => {
    const res = await axios.get(otherLocationsUrl, { params: { site: "bucharest" } });
    expect(res.status).toBe(200);
    expect(res.data).toEqual([]);
  });
});

describe("GET /api/instrument-pids/:uuid/locations/:id", () => {
  it("returns a location by id", async () => {
    const [first] = await listLocations();
    const res = await axios.get(`${locationsUrl}/${first.id}`);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({
      id: first.id,
      site: { id: "bucharest", humanReadableName: "Bucharest" },
      startDate: "2024-01-01",
      startTime: "08:00:00",
      stopDate: "2024-06-30",
      stopTime: "18:30:00",
    });
  });

  it("returns 404 for unknown id", async () => {
    await expect(axios.get(`${locationsUrl}/999999`)).rejects.toMatchObject(
      genResponse(404, { status: 404, errors: ["Location not found"] }),
    );
  });

  it("returns 400 for invalid id", async () => {
    await expect(axios.get(`${locationsUrl}/abc`)).rejects.toMatchObject(
      genResponse(400, { status: 400, errors: ["Invalid location id"] }),
    );
  });

  it("returns 404 when the location belongs to another instrument", async () => {
    const [first] = await listLocations();
    await expect(axios.get(`${otherLocationsUrl}/${first.id}`)).rejects.toMatchObject(
      genResponse(404, { status: 404, errors: ["Location not found"] }),
    );
  });
});

describe("PUT /api/instrument-pids/:uuid/locations/:id", () => {
  it("rejects without auth", async () => {
    const [first] = await listLocations();
    await expect(axios.put(`${locationsUrl}/${first.id}`, { description: "x" })).rejects.toMatchObject({
      response: { status: 401 },
    });
  });

  it("rejects without permission", async () => {
    const [first] = await listLocations();
    await expect(
      axios.put(`${locationsUrl}/${first.id}`, { description: "x" }, { auth: nopermCreds }),
    ).rejects.toMatchObject({ response: { status: 401 } });
  });

  it("updates fields partially and keeps the rest", async () => {
    const [first] = await listLocations();
    const res = await axios.put(
      `${locationsUrl}/${first.id}`,
      { description: "Updated description", altitude: 100 },
      { auth: managerCreds },
    );
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({
      id: first.id,
      site: { id: "bucharest" },
      description: "Updated description",
      altitude: 100,
      startDate: "2024-01-01",
      startTime: "08:00:00",
      stopDate: "2024-06-30",
      latitude: 44.348,
    });
  });

  it("switches from siteId to siteName and back", async () => {
    const [first] = await listLocations();
    const res = await axios.put(
      `${locationsUrl}/${first.id}`,
      { siteId: null, siteName: "Mobile campaign" },
      { auth: managerCreds },
    );
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ id: first.id, site: null, siteName: "Mobile campaign" });
    const back = await axios.put(
      `${locationsUrl}/${first.id}`,
      { siteId: "bucharest", siteName: null },
      { auth: managerCreds },
    );
    expect(back.data).toMatchObject({ site: { id: "bucharest" }, siteName: null });
  });

  it("rejects when the merged location has both siteId and siteName", async () => {
    const [first] = await listLocations();
    await expect(
      axios.put(`${locationsUrl}/${first.id}`, { siteName: "Somewhere" }, { auth: managerCreds }),
    ).rejects.toMatchObject(
      genResponse(400, {
        status: 400,
        errors: expect.arrayContaining(["siteId and siteName cannot both be defined"]),
      }),
    );
  });

  it("rejects stopTime without stopDate", async () => {
    const [first] = await listLocations();
    await expect(
      axios.put(`${locationsUrl}/${first.id}`, { stopDate: null, stopTime: "10:00" }, { auth: managerCreds }),
    ).rejects.toMatchObject(
      genResponse(400, {
        status: 400,
        errors: expect.arrayContaining(["stopDate must be defined when stopTime is defined"]),
      }),
    );
  });

  it("rejects startTime without startDate", async () => {
    const [first] = await listLocations();
    await expect(
      axios.put(`${locationsUrl}/${first.id}`, { startDate: null, startTime: "09:00" }, { auth: managerCreds }),
    ).rejects.toMatchObject(
      genResponse(400, {
        status: 400,
        errors: expect.arrayContaining(["startDate must be defined when startTime is defined"]),
      }),
    );
  });

  it("rejects non-string text fields", async () => {
    const [first] = await listLocations();
    for (const body of [{ startTime: 800 }, { stopDate: false }, { siteName: 42 }]) {
      await expect(axios.put(`${locationsUrl}/${first.id}`, body, { auth: managerCreds })).rejects.toMatchObject(
        genResponse(400, { status: 400, errors: ["Location text fields must be strings or null"] }),
      );
    }
  });

  it("rejects stopTime before startTime on the same date", async () => {
    const [first] = await listLocations();
    // first location has startDate 2024-01-01 and startTime 08:00:00
    await expect(
      axios.put(`${locationsUrl}/${first.id}`, { stopDate: "2024-01-01", stopTime: "07:30" }, { auth: managerCreds }),
    ).rejects.toMatchObject(
      genResponse(400, {
        status: 400,
        errors: expect.arrayContaining(["stopTime must not be before startTime on the same date"]),
      }),
    );
  });

  it("rejects out-of-range latitude and longitude", async () => {
    const [first] = await listLocations();
    await expect(
      axios.put(`${locationsUrl}/${first.id}`, { latitude: 91 }, { auth: managerCreds }),
    ).rejects.toMatchObject(
      genResponse(400, { status: 400, errors: expect.arrayContaining(["latitude must be between -90 and 90"]) }),
    );
    await expect(
      axios.put(`${locationsUrl}/${first.id}`, { longitude: -181 }, { auth: managerCreds }),
    ).rejects.toMatchObject(
      genResponse(400, { status: 400, errors: expect.arrayContaining(["longitude must be between -180 and 180"]) }),
    );
  });

  it("accepts boundary latitude and longitude values", async () => {
    const [first] = await listLocations();
    const res = await axios.put(
      `${locationsUrl}/${first.id}`,
      { latitude: -90, longitude: 180 },
      { auth: managerCreds },
    );
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ latitude: -90, longitude: 180 });
    const restored = await axios.put(
      `${locationsUrl}/${first.id}`,
      { latitude: 44.348, longitude: 26.029 },
      { auth: managerCreds },
    );
    expect(restored.data).toMatchObject({ latitude: 44.348, longitude: 26.029 });
  });

  it("rejects unknown site", async () => {
    const [first] = await listLocations();
    await expect(
      axios.put(`${locationsUrl}/${first.id}`, { siteId: "nonexistent" }, { auth: managerCreds }),
    ).rejects.toMatchObject(genResponse(400, { status: 400, errors: ["Site not found"] }));
  });

  it("returns 404 for unknown id", async () => {
    await expect(
      axios.put(`${locationsUrl}/999999`, { description: "x" }, { auth: managerCreds }),
    ).rejects.toMatchObject(genResponse(404, { status: 404, errors: ["Location not found"] }));
  });

  it("returns 400 for invalid id", async () => {
    await expect(axios.put(`${locationsUrl}/abc`, { description: "x" }, { auth: managerCreds })).rejects.toMatchObject(
      genResponse(400, { status: 400, errors: ["Invalid location id"] }),
    );
  });

  it("returns 404 when the location belongs to another instrument", async () => {
    const [first] = await listLocations();
    await expect(
      axios.put(`${otherLocationsUrl}/${first.id}`, { description: "x" }, { auth: managerCreds }),
    ).rejects.toMatchObject(genResponse(404, { status: 404, errors: ["Location not found"] }));
  });
});

describe("GET /api/instrument-pids/:uuid/locations?date=", () => {
  // State here: location A (siteId bucharest, 2024-01-01..2024-06-30) and
  // location B (siteName "Field campaign", from 2023-05-01, no stopDate).
  it("returns all locations active on the given date", async () => {
    const res = await axios.get(locationsUrl, { params: { date: "2024-03-15" } });
    expect(res.status).toBe(200);
    expect(res.data).toHaveLength(2);
    expect(res.data[0]).toMatchObject({ site: { id: "bucharest" }, startDate: "2024-01-01", stopDate: "2024-06-30" });
    expect(res.data[1]).toMatchObject({ site: null, siteName: "Field campaign", startDate: "2023-05-01" });
  });

  it("includes the boundary dates", async () => {
    for (const date of ["2024-01-01", "2024-06-30"]) {
      const res = await axios.get(locationsUrl, { params: { date } });
      expect(res.data.map((l: any) => (l.site ? l.site.id : null))).toEqual(["bucharest", null]);
    }
  });

  it("returns multiple locations sharing the same date range", async () => {
    const created = await axios.post(
      locationsUrl,
      { siteName: "Same dates", startDate: "2024-01-01", stopDate: "2024-06-30" },
      { auth: managerCreds },
    );
    expect(created.status).toBe(201);
    const res = await axios.get(locationsUrl, { params: { date: "2024-03-15" } });
    expect(res.data).toHaveLength(3);
    expect(res.data.map((l: any) => l.startDate)).toEqual(["2024-01-01", "2024-01-01", "2023-05-01"]);
    expect(res.data.map((l: any) => l.siteName ?? (l.site ? l.site.id : null)).sort()).toEqual(
      ["Same dates", "bucharest", "Field campaign"].sort(),
    );
    await axios.delete(`${locationsUrl}/${created.data.id}`, { auth: managerCreds });
  });

  it("returns only the open-ended location for dates after the closed one ends", async () => {
    const res = await axios.get(locationsUrl, { params: { date: "2025-01-01" } });
    expect(res.data).toHaveLength(1);
    expect(res.data[0]).toMatchObject({ site: null, siteName: "Field campaign", startDate: "2023-05-01" });
  });

  it("returns only the earlier location when the later one has not started", async () => {
    const res = await axios.get(locationsUrl, { params: { date: "2023-06-01" } });
    expect(res.data).toHaveLength(1);
    expect(res.data[0]).toMatchObject({ siteName: "Field campaign", startDate: "2023-05-01" });
  });

  it("returns an empty list when no location is active on the date", async () => {
    const res = await axios.get(locationsUrl, { params: { date: "2022-12-31" } });
    expect(res.status).toBe(200);
    expect(res.data).toEqual([]);
  });

  it("returns 400 for invalid date", async () => {
    await expect(axios.get(locationsUrl, { params: { date: "not-a-date" } })).rejects.toMatchObject(
      genResponse(400, { status: 400, errors: ["date is invalid"] }),
    );
    await expect(axios.get(locationsUrl, { params: { date: "2024-02-30" } })).rejects.toMatchObject({
      response: { status: 400 },
    });
  });

  it("returns 404 for unknown instrument pid", async () => {
    await expect(
      axios.get(`${backendPublicUrl}instrument-pids/${unknownUuid}/locations`, { params: { date: "2024-01-01" } }),
    ).rejects.toMatchObject(genResponse(404, { status: 404, errors: ["No instrument PID match this id"] }));
  });

  it("returns an empty list for locations of other instruments", async () => {
    const res = await axios.get(otherLocationsUrl, { params: { date: "2024-03-15" } });
    expect(res.status).toBe(200);
    expect(res.data).toEqual([]);
  });

  it("still returns the full list without a date param", async () => {
    const res = await axios.get(locationsUrl);
    expect(res.data).toHaveLength(2);
  });
});

describe("DELETE /api/instrument-pids/:uuid/locations/:id", () => {
  it("rejects without auth", async () => {
    const [first] = await listLocations();
    await expect(axios.delete(`${locationsUrl}/${first.id}`)).rejects.toMatchObject({ response: { status: 401 } });
  });

  it("rejects without permission", async () => {
    const [first] = await listLocations();
    await expect(axios.delete(`${locationsUrl}/${first.id}`, { auth: nopermCreds })).rejects.toMatchObject({
      response: { status: 401 },
    });
  });

  it("deletes a location", async () => {
    const locations = await listLocations();
    const target = locations.find((l) => l.siteName === "Field campaign")!;
    const res = await axios.delete(`${locationsUrl}/${target.id}`, { auth: managerCreds });
    expect(res.status).toBe(204);
    await expect(axios.get(`${locationsUrl}/${target.id}`)).rejects.toMatchObject({ response: { status: 404 } });
    await expect(axios.delete(`${locationsUrl}/${target.id}`, { auth: managerCreds })).rejects.toMatchObject({
      response: { status: 404 },
    });
    expect(await listLocations()).toHaveLength(1);
  });

  it("returns 404 for unknown id", async () => {
    await expect(axios.delete(`${locationsUrl}/999999`, { auth: managerCreds })).rejects.toMatchObject(
      genResponse(404, { status: 404, errors: ["Location not found"] }),
    );
  });

  it("returns 400 for invalid id", async () => {
    await expect(axios.delete(`${locationsUrl}/abc`, { auth: managerCreds })).rejects.toMatchObject(
      genResponse(400, { status: 400, errors: ["Invalid location id"] }),
    );
  });

  it("returns 404 when the location belongs to another instrument", async () => {
    const [first] = await listLocations();
    await expect(axios.delete(`${otherLocationsUrl}/${first.id}`, { auth: managerCreds })).rejects.toMatchObject(
      genResponse(404, { status: 404, errors: ["Location not found"] }),
    );
  });
});
