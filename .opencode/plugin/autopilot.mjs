import { AutoPilotPlugin } from '../../dist/plugin/index.js';

/**
 * OpenCode AutoPilot plugin shim.
 *
 * Place this file at `<your-project>/.opencode/plugin/autopilot.mjs`
 * (or the path configured by OpenCode for plugins).
 *
 * It re-exports the built AutoPilotPlugin factory from the local
 * `dist/` output so OpenCode can load it as a plugin.
 */
export default AutoPilotPlugin;
