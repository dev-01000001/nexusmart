"use client";

import React, { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { HOME_DARK_FOCUS } from "./platformStyles";

export function HomeHeroVideo() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onPlay = () => setPaused(false);
    const onPause = () => setPaused(true);
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      video.pause();
      setPaused(true);
    } else {
      const playPromise = video.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          setPaused(true);
        });
      }
    }

    return () => {
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
    };
  }, []);

  const handleToggle = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => {
        setPaused(true);
      });
    } else {
      video.pause();
    }
  };

  return (
    <>
      <video
        ref={videoRef}
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        poster="/atmosphere/jacquard-loom-poster.jpg"
        aria-hidden="true"
        tabIndex={-1}
        className="pointer-events-none absolute inset-0 size-full object-cover object-center motion-reduce:hidden"
      >
        <source src="/atmosphere/jacquard-loom-loop.webm" type="video/webm" />
      </video>

      <div className="pointer-events-none absolute inset-0 bg-foreground/70" aria-hidden="true" />

      <button
        type="button"
        onClick={handleToggle}
        aria-pressed={paused}
        aria-label={paused ? "Phát video nền" : "Tạm dừng video nền"}
        className={`absolute right-4 bottom-6 z-20 inline-flex size-11 items-center justify-center rounded-full border border-background/30 bg-foreground/80 text-background transition-colors hover:border-background/60 hover:bg-foreground motion-reduce:hidden md:right-8 md:bottom-8 ${HOME_DARK_FOCUS}`}
      >
        {paused ? (
          <Play className="size-4" aria-hidden="true" />
        ) : (
          <Pause className="size-4" aria-hidden="true" />
        )}
      </button>
    </>
  );
}
