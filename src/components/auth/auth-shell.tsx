import { getImageProps } from "next/image";
import type { ReactNode } from "react";

/** Screens on their side get the photo background; upright ones the photo band. Matches the `wide:` variant. */
const WIDE = "(min-width: 700px) and (orientation: landscape)";

/**
 * The sign-in look: a photo, the logo and the saying, with a card for the form, filling the screen without scrolling.
 * Screens on their side show the photo behind everything; upright ones show it as a band that the card overlaps, and the
 * band gives up height first. Scrolling only happens if the card cannot fit at all.
 */
export function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  const shared = { alt: "", sizes: "100vw", priority: true } as const;
  const { props: wide } = getImageProps({ ...shared, src: "/auth/auth-background.jpg", width: 2560, height: 1440 });
  const { props: band } = getImageProps({ ...shared, src: "/auth/idle-background.jpg", width: 2560, height: 1600 });

  return (
    <main className="relative flex h-svh flex-col overflow-x-hidden overflow-y-auto bg-auth-background wide:flex-row wide:items-start wide:justify-end">
      <div className="relative min-h-[220px] shrink grow-0 basis-[400px] overflow-hidden min-[580px]:basis-[560px] wide:absolute wide:inset-0 wide:min-h-0">
        <picture>
          <source media={WIDE} srcSet={wide.srcSet} sizes={wide.sizes} />
          {/* getImageProps gives this a compressed, resized source; a <picture> is the only way to swap photos by shape. */}
          <img {...band} alt="" className="absolute inset-x-0 top-20 h-[calc(100%-80px)] w-full object-cover object-bottom wide:top-0 wide:h-full wide:object-left-bottom [@media(orientation:landscape)_and_(max-aspect-ratio:29/20)]:object-[18%_100%]" />
        </picture>
        {/* eslint-disable @next/next/no-img-element -- the logo and lettering are already final artwork */}
        <img src="/auth/notify-logo-dark.png" alt="Notify Labs" className="absolute top-6 left-1/2 h-12 w-auto -translate-x-1/2 wide:top-[4.2vh] wide:left-[4.4vw] wide:h-[6.4vh] wide:translate-x-0" />
        <picture>
          <source media={WIDE} srcSet="/auth/saying-one-line.svg" />
          <img src="/auth/saying-two-lines.svg" alt="Teamwork makes the dream work" className="absolute top-[84px] left-1/2 w-[230px] -translate-x-1/2 wide:top-[11.8vh] wide:left-[4.2vw] wide:w-[min(54vw,82vh)] wide:translate-x-0" />
        </picture>
      </div>
      {/* The card's top sits where the design has it, and moves up only when the screen is too short for that. */}
      <div className="relative -mt-[30px] shrink-0 px-4 pb-3 wide:mt-0 wide:mr-[5vw] wide:px-0 wide:pt-[max(12px,min(27.1vh,calc(100svh-440px)))]">
        <div className="auth-card mx-auto w-full max-w-[420px] rounded-auth-card bg-card px-8 pt-10 pb-7 shadow-auth wide:w-[380px]">
          <h1 className="mb-6 text-[34px] leading-tight font-semibold">{title}</h1>
          {children}
        </div>
      </div>
    </main>
  );
}
