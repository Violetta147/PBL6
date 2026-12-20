export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startDeviceMonitor } = await import('./src/server/deviceMonitor');
    startDeviceMonitor();
    if (process.env.PBL6_QUEUE_CONVERSATIONS === '1' && process.env.PBL6_ADMIN_ONLY !== '1') {
      const { initializeConversationQueue } = await import('./src/server/storage');
      void initializeConversationQueue().catch(() => console.error('Could not initialize conversation sync queue'));
    }
  }
}
