import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { DotLottieReact, setWasmUrl } from "@lottiefiles/dotlottie-react";
import { signalBootFirstFrame } from "../lib/tauri";

// Point dotLottie runtime at the locally bundled WASM so animation renders offline
setWasmUrl("/dotlottie-player.wasm");

interface BootCurtainProps {
  isDataReady: boolean;
  onCurtainDismissed: () => void;
}

const SPRING_SPEC = {
  type: "spring" as const,
  stiffness: 380,
  damping: 28,
};

export function BootCurtain({
  isDataReady,
  onCurtainDismissed,
}: BootCurtainProps) {
  const [introComplete, setIntroComplete] = useState(false);
  const [visible, setVisible] = useState(true);
  const signalledFirstFrame = useRef(false);
  const dismissedNotified = useRef(false);
  const attachedDotLottie = useRef<unknown>(null);

  const notifyDismissed = useCallback(() => {
    if (dismissedNotified.current) return;
    dismissedNotified.current = true;
    onCurtainDismissed();
  }, [onCurtainDismissed]);

  const notifyFirstFrame = () => {
    if (signalledFirstFrame.current) return;
    signalledFirstFrame.current = true;
    void signalBootFirstFrame();
  };

  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      notifyFirstFrame();
    });
    // Guarantee intro completes smoothly even if Lottie events misfire
    const minTimer = window.setTimeout(() => {
      setIntroComplete(true);
    }, 2200);
    // Hard safety net so the curtain can never remain stuck
    const hardFailsafe = window.setTimeout(() => {
      setIntroComplete(true);
      setVisible(false);
    }, 4500);

    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(minTimer);
      window.clearTimeout(hardFailsafe);
    };
  }, []);

  useEffect(() => {
    if (!isDataReady || !introComplete || !visible) return;
    const exitTimer = window.setTimeout(() => {
      setVisible(false);
    }, 240);
    return () => window.clearTimeout(exitTimer);
  }, [isDataReady, introComplete, visible]);

  // Safety guarantee in case AnimatePresence onExitComplete is skipped
  useEffect(() => {
    if (visible) return;
    const fallbackTimer = window.setTimeout(() => {
      notifyDismissed();
    }, 750);
    return () => window.clearTimeout(fallbackTimer);
  }, [visible, notifyDismissed]);

  return (
    <AnimatePresence onExitComplete={notifyDismissed}>
      {visible && (
        <motion.div
          key="milk-boot-curtain"
          initial={{ opacity: 1, scale: 1 }}
          exit={{
            opacity: 0,
            scale: 1.024,
            transition: { duration: 0.55, ease: [0.22, 1, 0.36, 1] },
          }}
          className="boot-curtain-surface"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 9999,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            overflow: "hidden",
          }}
        >
          {/* Diagonal specular sheen */}
          <div
            className="boot-curtain-gloss"
            style={{
              position: "absolute",
              inset: 0,
              pointerEvents: "none",
            }}
          />

          {/* Soft ambient glow behind wordmark */}
          <div
            style={{
              position: "absolute",
              width: 520,
              height: 520,
              borderRadius: "50%",
              background:
                "radial-gradient(circle, rgba(255,255,255,0.95) 0%, rgba(236,234,226,0) 70%)",
              filter: "blur(24px)",
              pointerEvents: "none",
            }}
          />

          {/* Centered calligraphic "hello" Lottie reveal only (no green tick) */}
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={SPRING_SPEC}
            style={{
              position: "relative",
              width: 380,
              height: 180,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              filter: "drop-shadow(0 14px 28px rgba(32, 28, 22, 0.08))",
            }}
          >
            <DotLottieReact
              src="/Hello%20(apple).lottie"
              autoplay
              loop={false}
              speed={1.45}
              segment={[25, 430]}
              dotLottieRefCallback={(dotLottie) => {
                if (!dotLottie || attachedDotLottie.current === dotLottie) return;
                attachedDotLottie.current = dotLottie;
                const onPlay = () => notifyFirstFrame();
                const onComplete = () => setIntroComplete(true);
                dotLottie.addEventListener("play", onPlay);
                dotLottie.addEventListener("frame", onPlay);
                dotLottie.addEventListener("complete", onComplete);
                dotLottie.addEventListener("loadError", onComplete);
              }}
              style={{ width: "100%", height: "100%" }}
            />
          </motion.div>

          <motion.span
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.44 }}
            transition={{ delay: 0.25, duration: 0.45 }}
            style={{
              position: "absolute",
              bottom: 34,
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: "0.18em",
              textTransform: "uppercase",
              color: "#555046",
            }}
          >
            MilkyShell
          </motion.span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
