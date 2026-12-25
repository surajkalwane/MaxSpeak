import { useEffect, useState } from 'react';
import {
  appendLatencySample,
  computePipelineBreakdown,
  type LatencySample,
  type PipelineBreakdown,
} from '../utils/latencyMetrics';

const SESSION_KEY = 'maxspeak_latency_v1';

type LatencyListener = (samples: LatencySample[]) => void;

class LatencyTelemetryStore {
  private samples: LatencySample[] = [];
  private listeners = new Set<LatencyListener>();

  constructor() {
    this.samples = this.loadFromSession();
  }

  private loadFromSession(): LatencySample[] {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.sessionStorage.getItem(SESSION_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((s) => s && typeof s.id === 'string' && typeof s.stage === 'string' && typeof s.durationMs === 'number')
        : [];
    } catch {
      return [];
    }
  }

  private persistToSession() {
    if (typeof window === 'undefined') return;
    try {
      window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(this.samples));
    } catch {
      // Ignore storage quota errors
    }
  }

  private emit() {
    this.listeners.forEach((fn) => fn(this.samples));
  }

  subscribe(listener: LatencyListener): () => void {
    this.listeners.add(listener);
    listener(this.samples);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSamples(): LatencySample[] {
    return this.samples;
  }

  record(input: Omit<LatencySample, 'id' | 'timestamp'> & { id?: string; timestamp?: string }): LatencySample {
    const sample: LatencySample = {
      ...input,
      id: input.id || `lat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: input.timestamp || new Date().toISOString(),
    };
    this.samples = appendLatencySample(this.samples, sample, 60);
    this.persistToSession();
    this.emit();
    return sample;
  }

  clear() {
    this.samples = [];
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem(SESSION_KEY);
      } catch {
        // Ignore
      }
    }
    this.emit();
  }
}

export const latencyStore = new LatencyTelemetryStore();

export function useLatencyBreakdown(): {
  samples: LatencySample[];
  breakdown: PipelineBreakdown;
} {
  const [samples, setSamples] = useState<LatencySample[]>(() => latencyStore.getSamples());

  useEffect(() => {
    return latencyStore.subscribe(setSamples);
  }, []);

  return {
    samples,
    breakdown: computePipelineBreakdown(samples),
  };
}
