import type { Site } from "./Site";

export interface InstrumentLocation {
  id: number;
  site: Site | null;
  siteName: string | null;
  description: string | null;
  startDate: string;
  startTime: string | null;
  stopDate: string | null;
  stopTime: string | null;
  latitude: number | null;
  longitude: number | null;
  altitude: number | null;
}

export interface InstrumentLocationInput {
  siteId?: string | null;
  siteName?: string | null;
  description?: string | null;
  startDate?: string | null;
  startTime?: string | null;
  stopDate?: string | null;
  stopTime?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  altitude?: number | null;
}
