import React, { useSyncExternalStore } from "react";
import { useWaveform } from "../player/useWaveform.js";
import { WaveformLayer } from "../player/WaveformLayer.jsx";
import { clamp, time } from "./logic.js";

export function CompareTime({ position, duration }) {
  const value = useSyncExternalStore(position.subscribe, position.getSnapshot, position.getSnapshot);
  return <span className="a6-time">{time(value)} / {time(duration)}</span>;
}

export function CompareWave({ position, offset, track, duration, start, end, onSeek }) {
  const value = useSyncExternalStore(position.subscribe, position.getSnapshot, position.getSnapshot) + offset;
  return <Wave track={track} position={value} duration={duration} start={start} end={end} onSeek={onSeek}/>;
}

// Review shares this waveform too; it retains its ordinary numeric playhead.
export function Wave({ track, position, duration, start, end, onSeek }) {
  const { bars, status } = useWaveform(track, !!track);
  return <div className="a6-wave">
    {status === "ready" && <><WaveformLayer bars={bars}/><WaveformLayer bars={bars} active/></>}
    {end > start && <span className="a6-range" style={{ left: (start / duration * 100) + "%", width: ((end - start) / duration * 100) + "%" }}/>}
    <span className="a6-head" style={{ left: (position / Math.max(1, duration) * 100) + "%" }}/>
    <input type="range" aria-label="Playback position" min="0" max={Math.max(1, duration)} value={clamp(position, 0, Math.max(1, duration))} onChange={event => onSeek(+event.target.value)}/>
  </div>;
}
