import type { TileState } from '../types';

class SoundEngine {
  private ctx: AudioContext | null = null;
  public enabled = true;

  private getContext(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private playTone(freq: number, duration: number, type: OscillatorType, gainPeak: number, delaySec = 0) {
    const ctx = this.getContext();
    if (!ctx) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playTileFlip(state: Exclude<TileState, 'empty'>, index: number) {
    const delay = index * 0.12;
    const scalePass = [523.25, 587.33, 659.25, 783.99, 1046.5];
    if (state === 'pass') {
      this.playTone(scalePass[index % scalePass.length], 0.16, 'triangle', 0.08, delay);
    } else if (state === 'close') {
      this.playTone(392.0, 0.14, 'sine', 0.07, delay);
    } else {
      this.playTone(196.0, 0.12, 'sawtooth', 0.04, delay);
    }
  }

  playVictory() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => {
      this.playTone(n, 0.28, 'triangle', 0.09, 0.58 + i * 0.08);
    });
  }

  playError() {
    this.playTone(180, 0.14, 'sawtooth', 0.05, 0);
    this.playTone(145, 0.18, 'sawtooth', 0.045, 0.09);
  }

  playHint() {
    this.playTone(698.46, 0.12, 'sine', 0.05, 0);
    this.playTone(880.0, 0.18, 'sine', 0.05, 0.08);
  }
}

export const soundEngine = new SoundEngine();
