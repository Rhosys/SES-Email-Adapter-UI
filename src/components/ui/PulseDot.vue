<template>
  <!-- Small dot with a soft ping ring; the ring is dropped for users who prefer reduced motion. -->
  <span class="relative inline-flex h-2 w-2 shrink-0" aria-hidden="true">
    <span class="absolute inline-flex h-full w-full rounded-full bg-current opacity-60 motion-safe:animate-ping" />
    <span class="relative inline-flex h-2 w-2 rounded-full bg-current" />
  </span>
</template>
