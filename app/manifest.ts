import type { MetadataRoute } from 'next';

/** The name and icons a phone uses when someone keeps Splashz on their home screen. The art is the existing logo. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Splashz',
    short_name: 'Splashz',
    description: 'Stablecoin payments for businesses.',
    start_url: '/dashboard',
    display: 'standalone',
    background_color: '#ffffff',
    icons: [
      { src: '/icon.png', sizes: '512x512', type: 'image/png' },
      { src: '/apple-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  };
}
