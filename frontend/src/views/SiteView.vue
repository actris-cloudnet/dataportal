<template>
  <div v-if="!error && response" id="sitelanding">
    <LandingHeader :title="response.humanReadableName" :subtitle="subtitle">
      <template #tags>
        <BaseTag
          v-if="response.actrisId"
          type="actris"
          title="This station is a component of an ACTRIS National Facility."
        >
          ACTRIS
        </BaseTag>
        <BaseTag
          v-if="response.type.includes('arm')"
          type="arm"
          title="Cloudnet data for Atmospheric Radiation Measurement (ARM) User Facility."
        >
          ARM
        </BaseTag>
        <BaseTag
          v-if="response.type.includes('cloudnet')"
          type="cloudnet"
          title="Permanent station with Cloudnet instrumentation."
        >
          Cloudnet
        </BaseTag>
        <BaseTag
          v-if="response.type.includes('polarin')"
          type="polarin"
          title="This station is a part of the Polar Research Infrastructure Network."
        >
          POLARIN
        </BaseTag>
        <BaseTag
          v-if="response.type.includes('ri-urbans')"
          type="ri-urbans"
          title="This station has provided data within the framework of RI-URBANS project."
        >
          RI-URBANS
        </BaseTag>
        <BaseTag
          v-if="response.type.includes('campaign')"
          type="experimental"
          title="Short-term measurement campaign with full Cloudnet instrumentation."
        >
          Campaign
        </BaseTag>
        <BaseTag
          v-else-if="response.type.includes('other')"
          type="legacy"
          title="Long-term site with some cloud remote sensing instrumentation."
        >
          Associate
        </BaseTag>
        <BaseTag
          v-if="response.type.includes('model')"
          type="volatile"
          title="This site only has data from numerical weather prediction (NWP) models."
        >
          Model
        </BaseTag>
        <BaseTag
          v-if="response.type.includes('fmi-radar')"
          type="fmi"
          title="This station is part of FMI radar network."
        >
          FMI
        </BaseTag>
        <BaseTag v-else-if="response.type.includes('hidden')" type="experimental">Hidden</BaseTag>
      </template>
      <template #tabs>
        <router-link class="tab" :to="{ name: 'Site' }">
          <img :src="radarIcon" alt="" />
          Summary
        </router-link>
        <router-link class="tab" :to="{ name: 'SiteProducts' }">
          <img :src="folderIcon" alt="" />
          Products
        </router-link>
        <router-link class="tab" :to="{ name: 'SiteContacts' }">
          <img :src="contactsIcon" alt="" />
          Contacts
        </router-link>
        <router-link class="tab" :to="{ name: 'SiteNominalInstruments' }">
          <img :src="lidarIcon" alt="" />
          Instruments
        </router-link>
      </template>
    </LandingHeader>
    <router-view :site="response" @update:site="response = $event" />
  </div>
  <!-- prettier-ignore -->
  <ApiError :response="(response as any)" v-else-if="error" />
</template>

<script lang="ts" setup>
import { onMounted, ref, computed } from "vue";
import axios from "axios";
import type { Site } from "@shared/entity/Site";
import { backendUrl } from "@/lib";
import ApiError from "./ApiError.vue";
import { useTitle } from "@/router";
import BaseTag from "@/components/BaseTag.vue";
import LandingHeader from "@/components/LandingHeader.vue";
import folderIcon from "@/assets/icons/icons8-folder-48.png";
import radarIcon from "@/assets/icons/radar.png";
import contactsIcon from "@/assets/icons/contacts.png";
import lidarIcon from "@/assets/icons/lidar.png";

export interface Props {
  siteId: string;
}

const props = defineProps<Props>();

const response = ref<Site | null>(null);
const error = ref(false);
const title = computed(() => [response.value?.humanReadableName, "Sites"]);

useTitle(title);

const subtitle = computed(() => {
  let result = "Measurement station";
  if (response.value?.country) {
    result += ` in ${response.value.country}`;
  }
  return result;
});

onMounted(() => {
  axios
    .get(`${backendUrl}sites/${props.siteId}`)
    .then((res) => {
      response.value = res.data;
    })
    .catch((e) => {
      error.value = true;
      response.value = e.response;
    });
});
</script>

<style scoped lang="scss">
:deep(.pagewidth) {
  max-width: 1000px;
}
</style>
