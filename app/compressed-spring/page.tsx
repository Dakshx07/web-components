import type { Metadata } from 'next';
import { CompressedSpring } from '@/components/CompressedSpring/CompressedSpring';

export const metadata: Metadata = {
  title: 'Compressed Spring | 3D Flower Packing',
  description:
    'Interactive WebGL / Rapier3D recreation of the Compressed Spring Cinema 4D flower packing animation.',
};

export default function CompressedSpringPage() {
  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-[#F5F3F6]">
      <CompressedSpring
        flowerCount={320}
        autoPlay
        loop
        cycleDuration={11.5}
        interactive
        showControls
      />
    </main>
  );
}
