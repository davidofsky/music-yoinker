export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { default: following } = await import('./lib/following');
    following.start();
    const { default: downloader } = await import('./lib/downloader');
    downloader.start();
  }
}
