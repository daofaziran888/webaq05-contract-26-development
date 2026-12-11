<template>
  <ol class="contract-sections">
    <li v-for="section in sections" :key="section.id" :data-section-id="section.id">
      <component :is="elements[section.format]">{{ section.text }}</component>
      <small v-if="showScope">{{ section.scope }}</small>
      <small v-if="showInternalNote && section.internalNote" class="internal-note">经办说明：{{ section.internalNote }}</small>
    </li>
  </ol>
</template>

<script setup lang="ts">
import type { Format, Section } from '@/domain/material-circulation'

defineProps<{ sections: Section[]; showScope?: boolean; showInternalNote?: boolean }>()

const elements: Record<Format, 'span' | 'em' | 'strong' | 'del'> = {
  正文: 'span',
  强调: 'em',
  重点: 'strong',
  删除线: 'del',
}
</script>

<style scoped>
.contract-sections { margin: .75rem 0; padding-left: 1.3rem; }
.contract-sections li { padding: .25rem 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.contract-sections small { margin-inline-start: .6rem; color: #4b5563; }
.contract-sections .internal-note { display: block; margin-inline-start: 0; color: #92400e; }
</style>
