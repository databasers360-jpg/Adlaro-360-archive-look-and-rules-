import { useEffect, useRef, useState } from "react";
import {
  Download,
  Maximize2,
  Minimize2,
  Music2,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";
import { formatMediaTime, formatTrainingFileSize } from "@/lib/training-rules";

interface TrainingMediaPlayerProps {
  kind: "video" | "audio";
  src: string;
  title: string;
  fileName: string;
  fileExt: string;
  fileSize: number;
  onDownload: () => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2] as const;

export function TrainingMediaPlayer({
  kind,
  src,
  title,
  fileName,
  fileExt,
  fileSize,
  onDownload,
}: TrainingMediaPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setMediaError(null);
  }, [src]);

  useEffect(() => {
    const onFsChange = () => {
      const fsEl = document.fullscreenElement;
      setIsFullscreen(Boolean(fsEl && containerRef.current && fsEl === containerRef.current));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const togglePlay = async () => {
    const el = mediaRef.current;
    if (!el || mediaError) return;
    if (el.paused) {
      try {
        await el.play();
        setPlaying(true);
      } catch {
        setMediaError(
          `Your browser cannot play .${fileExt.toUpperCase()} natively. Download the file to open it locally.`,
        );
      }
    } else {
      el.pause();
      setPlaying(false);
    }
  };

  const handleSeek = (value: number) => {
    const el = mediaRef.current;
    if (!el) return;
    el.currentTime = value;
    setCurrentTime(value);
  };

  const handleVolumeChange = (nextVol: number) => {
    const el = mediaRef.current;
    const clamped = Math.max(0, Math.min(1, nextVol));
    setVolume(clamped);
    if (clamped > 0 && muted) {
      setMuted(false);
      if (el) el.muted = false;
    }
    if (clamped === 0) {
      setMuted(true);
      if (el) el.muted = true;
    }
    if (el) el.volume = clamped;
  };

  const toggleMute = () => {
    const el = mediaRef.current;
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (el) el.muted = nextMuted;
  };

  const handleSpeedChange = (nextRate: number) => {
    const el = mediaRef.current;
    setPlaybackRate(nextRate);
    if (el) el.playbackRate = nextRate;
  };

  const toggleFullscreen = async () => {
    if (kind !== "video") return;
    const container = containerRef.current;
    const videoEl = mediaRef.current as
      (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!container) return;

    try {
      if (document.fullscreenElement === container) {
        await document.exitFullscreen();
      } else if (container.requestFullscreen) {
        await container.requestFullscreen();
      } else if (videoEl?.webkitEnterFullscreen) {
        videoEl.webkitEnterFullscreen();
      }
    } catch {
      if (videoEl?.webkitEnterFullscreen) {
        videoEl.webkitEnterFullscreen();
      }
    }
  };

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const progressPct = safeDuration > 0 ? Math.min(100, (currentTime / safeDuration) * 100) : 0;

  return (
    <div
      ref={containerRef}
      className={`tr-player ${kind === "video" ? "tr-player-video" : "tr-player-audio"} ${isFullscreen ? "is-fullscreen" : ""}`}
    >
      {kind === "video" ? (
        <div className="tr-video-stage" onClick={() => void togglePlay()}>
          <video
            ref={(node) => {
              mediaRef.current = node;
            }}
            src={src}
            preload="metadata"
            playsInline
            onLoadedMetadata={(e) => {
              setDuration(e.currentTarget.duration || 0);
              e.currentTarget.volume = volume;
              e.currentTarget.muted = muted;
              e.currentTarget.playbackRate = playbackRate;
            }}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onError={() =>
              setMediaError(
                `Your browser cannot decode .${fileExt.toUpperCase()} video playback directly. You can still download the file to watch it in a desktop player.`,
              )
            }
          />
          {!playing && !mediaError && (
            <button
              type="button"
              className="tr-video-overlay-play"
              aria-label="Play video"
              onClick={(e) => {
                e.stopPropagation();
                void togglePlay();
              }}
            >
              <Play size={28} fill="currentColor" />
            </button>
          )}
        </div>
      ) : (
        <div className="tr-audio-stage">
          <div className={`tr-audio-disc ${playing ? "is-playing" : ""}`} aria-hidden="true">
            <Music2 size={28} />
          </div>
          <div className="tr-audio-meta">
            <div className="tr-audio-title">{title}</div>
            <div className="tr-audio-sub">
              <span>{fileName}</span>
              <span>•</span>
              <span>{fileExt.toUpperCase()}</span>
              <span>•</span>
              <span>{formatTrainingFileSize(fileSize)}</span>
            </div>
          </div>
          <audio
            ref={(node) => {
              mediaRef.current = node;
            }}
            src={src}
            preload="metadata"
            onLoadedMetadata={(e) => {
              setDuration(e.currentTarget.duration || 0);
              e.currentTarget.volume = volume;
              e.currentTarget.muted = muted;
              e.currentTarget.playbackRate = playbackRate;
            }}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onError={() =>
              setMediaError(
                `Your browser cannot decode .${fileExt.toUpperCase()} audio playback directly. You can download the file to listen locally.`,
              )
            }
          />
        </div>
      )}

      {mediaError ? (
        <div className="tr-player-error">
          <p>{mediaError}</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={onDownload}>
            <Download size={14} />
            Download {fileExt.toUpperCase()}
          </button>
        </div>
      ) : (
        <div className="tr-player-controls">
          <div className="tr-progress-row">
            <span className="tr-time-code">{formatMediaTime(currentTime)}</span>
            <input
              type="range"
              className="tr-seek-slider"
              aria-label="Seek media timeline"
              min={0}
              max={safeDuration || 100}
              step={0.1}
              value={safeDuration > 0 ? currentTime : 0}
              disabled={safeDuration <= 0}
              onChange={(e) => handleSeek(Number(e.target.value))}
              style={{
                background: `linear-gradient(to right, var(--accent) ${progressPct}%, var(--border) ${progressPct}%)`,
              }}
            />
            <span className="tr-time-code">{formatMediaTime(safeDuration)}</span>
          </div>

          <div className="tr-controls-bar">
            <div className="tr-controls-left">
              <button
                type="button"
                className="tr-ctrl-btn tr-ctrl-primary"
                onClick={() => void togglePlay()}
                aria-label={playing ? "Pause" : "Play"}
                title={playing ? "Pause" : "Play"}
              >
                {playing ? <Pause size={16} /> : <Play size={16} fill="currentColor" />}
                <span>{playing ? "Pause" : "Play"}</span>
              </button>

              <div className="tr-volume-group">
                <button
                  type="button"
                  className="tr-ctrl-btn"
                  onClick={toggleMute}
                  aria-label={muted || volume === 0 ? "Unmute" : "Mute"}
                  title={muted || volume === 0 ? "Unmute" : "Mute"}
                >
                  {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
                </button>
                <input
                  type="range"
                  className="tr-volume-slider"
                  aria-label="Volume"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="tr-controls-right">
              <label className="tr-speed-label">
                <span className="sr-only">Playback speed</span>
                <select
                  className="tr-speed-select"
                  aria-label="Playback speed"
                  value={playbackRate}
                  onChange={(e) => handleSpeedChange(Number(e.target.value))}
                >
                  {SPEED_OPTIONS.map((rate) => (
                    <option key={rate} value={rate}>
                      {rate}x
                    </option>
                  ))}
                </select>
              </label>

              {kind === "video" && (
                <button
                  type="button"
                  className="tr-ctrl-btn"
                  onClick={() => void toggleFullscreen()}
                  aria-label={isFullscreen ? "Exit full screen" : "Enter full screen"}
                  title={isFullscreen ? "Exit full screen" : "Full screen"}
                >
                  {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                  <span className="tr-hide-xs">{isFullscreen ? "Exit" : "Full screen"}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
