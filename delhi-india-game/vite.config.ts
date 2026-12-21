import { defineConfig } from 'vite';

/**
 * Production chunking for the expedition build.
 *
 * The drive boots from a single entry, so the goal is to keep the entry chunk
 * small by isolating large, independently-cacheable vendors (Three.js, the XR
 * runtime, the Spark splat renderer, audio/vision bundles). Route datasets and
 * secondary drawers are imported dynamically by their consumers and land in
 * their own chunks automatically.
 */
export default defineConfig({
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id: string): string | undefined {
          if (!id.includes('node_modules')) {
            // Application modules grouped by subsystem so the entry chunk only
            // carries the boot shell; each subsystem loads as a cached chunk.
            const source = id.replace(/\\/g, '/');
            if (source.includes('/src/game/DriveSimulation')) return 'app-drive';
            if (source.includes('/src/world/')) return 'app-world';
            if (source.includes('/src/ui/')) return 'app-ui';
            if (source.includes('/src/sim/')) return 'app-sim';
            if (source.includes('/src/graphics/') || source.includes('/src/lib/math/')) return 'app-math-graphics';
            if (source.includes('/src/audio/')) return 'app-audio';
            if (source.includes('/src/assets/')) return 'app-assets';
            return undefined;
          }
          if (id.includes('@sparkjsdev') || id.includes('spark.module')) return 'vendor-spark';
          if (id.includes('three')) return 'vendor-three';
          if (id.includes('xrblocks')) return 'vendor-xrblocks';
          if (id.includes('@mediapipe') || id.includes('vision_bundle')) return 'vendor-vision';
          if (id.includes('openai')) return 'vendor-openai';
          if (id.includes('@dimforge') || id.includes('rapier')) return 'vendor-physics';
          if (id.includes('d3')) return 'vendor-d3';
          return 'vendor-misc';
        },
      },
    },
  },
});
