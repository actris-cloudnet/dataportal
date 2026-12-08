<template>
  <main class="pagewidth">
    <h2>Instrument</h2>
    <dl>
      <dt>PID</dt>
      <dd>
        <CopyableText :value="instrumentInfo.pid">
          <a :href="instrumentInfo.pid">{{ instrumentInfo.pid }}</a>
        </CopyableText>
      </dd>
      <dt>{{ instrumentInfo.owners.length === 1 ? "Owner" : "Owners" }}</dt>
      <dd>
        <ul>
          <li v-for="owner in instrumentInfo.owners" :key="owner">{{ owner }}</li>
        </ul>
      </dd>
      <dt>Model</dt>
      <dd>
        <a :href="instrumentInfo.modelUrl" target="_blank" v-if="instrumentInfo.modelUrl">{{ instrumentInfo.model }}</a>
        <span v-else>{{ instrumentInfo.model }}</span>
      </dd>
      <dt>Type</dt>
      <dd>
        <a :href="instrumentInfo.typeUrl" target="_blank" v-if="instrumentInfo.typeUrl">{{ instrumentInfo.type }}</a>
        <span v-else>{{ instrumentInfo.type }}</span>
      </dd>
      <template v-if="instrumentInfo.serialNumber">
        <dt>Serial number</dt>
        <dd>{{ instrumentInfo.serialNumber }}</dd>
      </template>
    </dl>
    <template v-if="instrumentInfo.locations.length > 0">
      <h2>Sites</h2>
      <table class="locations">
        <tbody>
          <tr v-for="location in instrumentInfo.locations" :key="`${location.siteId}:${location.startDate}`">
            <td>{{ location.startDate }}</td>
            <td>–</td>
            <td>{{ location.endDate >= yesterdayString ? "now" : location.endDate }}</td>
            <td>
              <router-link :to="{ name: 'Site', params: { siteId: location.siteId } }">
                {{ location.humanReadableName }}
              </router-link>
            </td>
          </tr>
        </tbody>
      </table>
    </template>
    <template v-if="locations.length > 0">
      <h2>Coordinates</h2>
      <table class="locations">
        <tbody>
          <tr v-for="loc in locations" :key="loc.id">
            <td>{{ formatDateTime(loc.startDate, loc.startTime) }}</td>
            <td>–</td>
            <td>{{ formatDateTime(loc.stopDate, loc.stopTime) }}</td>
            <td>
              <router-link v-if="loc.site" :to="{ name: 'Site', params: { siteId: loc.site.id } }">
                {{ loc.site.humanReadableName }}
              </router-link>
              <span v-else>
                {{ loc.siteName }}
              </span>
            </td>
            <td>
              {{ loc.description }}
            </td>
            <td>
              {{ loc.latitude != null ? formatLatitude(loc.latitude) : "-" }}
            </td>
            <td>
              {{ loc.longitude != null ? formatLongitude(loc.longitude) : "-" }}
            </td>
            <td>
              {{ loc.altitude != null ? `${loc.altitude} m a.s.l.` : "-" }}
            </td>
          </tr>
        </tbody>
      </table>
    </template>

    <template v-if="uploadStatus">
      <template v-if="selectedViz == 'products' && dataStatus && selectedProductId">
        <h2>Product quality / availability &ndash; {{ selectedProductName }}</h2>
        <ProductAvailabilityVisualizationSingle
          :dataStatus="dataStatus"
          :year="selectedYear"
          :productId="selectedProductId"
          :sites="sites"
        />
      </template>
      <template v-else-if="selectedViz == 'products' && dataStatus">
        <h2>Product availability</h2>
        <InstrumentVisualization :dataStatus="dataStatus" :year="selectedYear" :sites="sites" />
      </template>
      <template v-else-if="selectedViz == 'count' && uploadStatus && uploadStatus.dates.length > 0">
        <h2>Number of uploaded raw files</h2>
        <UploadVisualization :uploadStatus="uploadStatus" :type="selectedViz" :year="selectedYear" />
      </template>
      <template v-else-if="selectedViz == 'size' && uploadStatus && uploadStatus.dates.length > 0">
        <h2>Total size of uploaded raw files</h2>
        <UploadVisualization :uploadStatus="uploadStatus" :type="selectedViz" :year="selectedYear" />
      </template>
      <template v-if="uploadStatus.dates.length > 0 || selectedSiteId">
        <div class="viz-options">
          <div class="viz-option viz-type-select">
            <custom-multiselect
              v-model="selectedViz"
              label="Visualisation"
              :options="visualisationOptions"
              id="instrumentVizSelect"
            />
          </div>
          <div class="viz-option site-select" v-if="siteOptions.length > 1">
            <custom-multiselect
              v-model="selectedSiteId"
              label="Site"
              :options="siteOptions"
              id="siteSelect"
              clearable
            />
          </div>
          <div
            class="viz-option"
            style="width: 370px"
            v-if="dataStatus && dataStatus.availableProducts.length > 1 && selectedViz === 'products'"
          >
            <custom-multiselect
              v-model="selectedProductId"
              label="Product"
              :options="dataStatus.availableProducts"
              id="singleProductSelect"
              :getIcon="getProductIcon"
              clearable
            />
          </div>
          <div class="viz-option year-select">
            <custom-multiselect
              v-model="selectedYearOption"
              label="Year"
              :options="yearOptions"
              id="yearSelect"
              clearable
            />
          </div>
        </div>
      </template>
    </template>
    <BaseSpinner v-else class="spinner" />
    <div v-if="uploadStatus && uploadStatus.dates.length === 0">
      <p class="no-data">No data available</p>
    </div>
  </main>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref, watch } from "vue";

import type { InstrumentInfo } from "@shared/entity/Instrument";
import { backendUrl, compareValues, dateToString, formatLatitude, formatLongitude } from "@/lib";
import { parseDataStatus, parseUploadStatus, type DataStatus, type UploadStatus } from "@/lib/DataStatusParser";
import InstrumentVisualization from "@/components/InstrumentVisualization.vue";
import UploadVisualization from "@/components/UploadVisualization.vue";
import CustomMultiselect from "@/components/MultiSelect.vue";
import BaseSpinner from "@/components/BaseSpinner.vue";
import ProductAvailabilityVisualizationSingle from "../ProductAvailabilityVisualizationSingle.vue";
import CopyableText from "@/components/landing/CopyableText.vue";
import { getProductIcon } from "@/lib";
import type { Site } from "@shared/entity/Site";
import type { InstrumentLocation } from "@shared/entity/InstrumentLocation";
import axios from "axios";

export interface Props {
  instrumentInfo: InstrumentInfo;
}

const props = defineProps<Props>();

const selectedViz = ref<string>("");
const dataStatus = ref<DataStatus>();
const uploadStatus = ref<UploadStatus>();

const selectedYearOption = ref<string | null>(null);
const selectedYear = computed(() => (selectedYearOption.value ? parseInt(selectedYearOption.value) : undefined));
const yearOptions = computed(() => {
  if (!uploadStatus.value) return [];
  return uploadStatus.value.years.map((year) => ({ id: year.toString(), humanReadableName: year.toString() }));
});
const sites = computed(() =>
  props.instrumentInfo.locations.map(
    (location) =>
      ({
        id: location.siteId,
        humanReadableName: location.humanReadableName,
      }) as Site,
  ),
);
const siteOptions = computed(() =>
  [...new Map(sites.value.map((site) => [site.id, site])).values()].sort((a, b) =>
    compareValues(a.humanReadableName, b.humanReadableName),
  ),
);
const selectedSiteId = ref<string | null>(null);
const locations = ref<InstrumentLocation[]>([]);

const selectedProductId = ref<string | null>(null);
const selectedProductName = computed(() => {
  if (!dataStatus.value || !selectedProductId.value || !dataStatus.value.availableProducts) {
    return null;
  }
  const product = dataStatus.value.availableProducts.find((product) => product.id === selectedProductId.value);
  if (!product) return null;
  return product.humanReadableName;
});

const yesterday = new Date();
yesterday.setUTCDate(yesterday.getUTCDate() - 1);
const yesterdayString = dateToString(yesterday);

const visualisationOptions = computed(() => {
  if (!dataStatus.value) return [];
  const a = [
    { id: "products", humanReadableName: "Products" },
    { id: "count", humanReadableName: "File count" },
    { id: "size", humanReadableName: "Total size" },
  ];
  return dataStatus.value.availableProducts.length > 0 ? a : a.filter((option) => option.id !== "products");
});

let requestId = 0;

async function loadStatus() {
  const currentRequest = ++requestId;
  const site = selectedSiteId.value ?? undefined;
  const [newDataStatus, newUploadStatus] = await Promise.all([
    parseDataStatus({ instrumentPid: props.instrumentInfo.pid, site }),
    parseUploadStatus(props.instrumentInfo.pid, site),
  ]);
  if (currentRequest !== requestId) return; // Ignore stale responses
  dataStatus.value = newDataStatus;
  uploadStatus.value = newUploadStatus;
  const products = newDataStatus.availableProducts;
  const hasViz = visualisationOptions.value.some((option) => option.id === selectedViz.value);
  if (!hasViz) {
    selectedViz.value = products.length > 0 ? "products" : "count";
  }
  if (products.length === 1) {
    selectedProductId.value = products[0].id;
  } else if (!products.some((product) => product.id === selectedProductId.value)) {
    selectedProductId.value = null;
  }
  if (!yearOptions.value.some((option) => option.id === selectedYearOption.value)) {
    selectedYearOption.value = null;
  }
}

async function loadLocations() {
  const res = await axios.get<InstrumentLocation[]>(
    `${backendUrl}instrument-pids/${props.instrumentInfo.uuid}/locations`,
  );
  locations.value = res.data;
}

function formatDateTime(date: string | null, time: string | null) {
  if (!date) return "now";
  return time ? `${date} ${time.slice(0, 5)}` : date;
}

onMounted(loadStatus);
watch(selectedSiteId, loadStatus);
onMounted(loadLocations);
</script>

<style scoped lang="scss">
h2 {
  margin-top: 1rem;
  margin-bottom: 1rem;
  font-size: 130%;
  font-weight: 400;
}

h2:not(:first-child) {
  margin-top: 2rem;
}

dl {
  display: grid;
  grid-template-columns: minmax(min-content, 10rem) auto;
  row-gap: 0.4rem;
}

@media screen and (max-width: 600px) {
  dl {
    display: flex;
    flex-direction: column;
    row-gap: 0;

    dd + dt {
      margin-top: 0.5rem;
    }
  }
}

dt {
  font-weight: 500;
}

.locations {
  border-spacing: 0px 4px;

  td:nth-child(1),
  td:nth-child(3) {
    font-variant: tabular-nums;
    font-size: 90%;
    color: #555;
  }

  td:nth-child(2) {
    padding: 0 0.5rem;
  }

  td:nth-child(3) {
    padding-right: 1rem;
  }

  td:nth-child(5),
  td:nth-child(6),
  td:nth-child(7),
  td:nth-child(8) {
    color: #555;
    font-size: 90%;
    padding-left: 1rem;
  }
}

.viz-options {
  display: flex;
  gap: 1rem;
  padding-bottom: 5rem;
  align-items: baseline;
}

.no-data {
  margin-top: 2rem;
  color: gray;
}

.viz-type-select {
  width: 200px;
  padding-top: 30px;
}

.site-select {
  width: 200px;
}

.year-select {
  width: 130px;
}

.spinner {
  margin-top: 2rem;
}
</style>
