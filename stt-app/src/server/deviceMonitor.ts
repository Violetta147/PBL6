import { record } from './admin';

export function monitoredDevice() {
  const url = new URL(process.env.PBL6_M2_URL || 'http://127.0.0.1:8765');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash || url.origin.length > 200) {
    throw new Error('PBL6_M2_URL cần địa chỉ gốc HTTP hoặc HTTPS của M2.');
  }
  return url.origin;
}

async function readDevice(device: string) {
  try {
    const response = await fetch(device + '/api/state', {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3500),
    });
    if (!response.ok) return { device, state: 'error' };
    const snapshot = await response.json();
    if (typeof snapshot?.running !== 'boolean' || !Number.isFinite(snapshot.capture_fps))
      return { device, state: 'error' };
    return {
      device,
      state: snapshot.vision_status === 'offline' ? 'vision_offline'
        : snapshot.last_error ? 'error' : snapshot.running || snapshot.draining ? 'running' : 'idle',
      camera: snapshot.running ? snapshot.capture_fps : null,
      pose: snapshot.running ? snapshot.pose_fps : null,
      queue: snapshot.queue_depth,
    };
  } catch (error) {
    return { device, state: error instanceof SyntaxError ? 'error' : 'offline' };
  }
}

export function startDeviceMonitor() {
  const runtime = globalThis as typeof globalThis & { pbl6MonitorStarted?: boolean };
  if (runtime.pbl6MonitorStarted) return;
  const device = monitoredDevice();
  runtime.pbl6MonitorStarted = true;
  async function poll() {
    try {
      record(await readDevice(device));
    } catch (error) {
      console.error('Không ghi được lịch sử M2', error);
    } finally {
      setTimeout(poll, 3000).unref();
    }
  }
  void poll();
}
