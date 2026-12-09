/**
 * Clean-room MIT Windows system audio player bridge using WPF MediaPlayer over a persistent worker.
 * Copyright (c) 2026 as124da1231. Released under the MIT License.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export type VoiceStarted = (startedAt: number, durationMs?: number) => void;

export interface SystemVoicePlayer {
  readonly canReportStart: boolean;
  warm(): void;
  interrupt(): void;
  stop(): Promise<void>;
  play(audio: Buffer, volume: number, signal: AbortSignal, onStarted?: VoiceStarted): Promise<void>;
}

function detectAudioExtension(buf: Buffer): string {
  if (buf.length >= 12 && buf.subarray(0, 4).equals(Buffer.from('RIFF')) && buf.subarray(8, 12).equals(Buffer.from('WAVE'))) {
    return '.wav';
  }
  if (buf.length >= 4 && buf.subarray(0, 4).equals(Buffer.from('OggS'))) return '.ogg';
  if (buf.length >= 4 && buf.subarray(0, 4).equals(Buffer.from('fLaC'))) return '.flac';
  if (buf.length >= 8 && buf.subarray(4, 8).equals(Buffer.from('ftyp'))) return '.m4a';
  return '.mp3';
}

const PS_WORKER_SCRIPT = `
Add-Type -AssemblyName PresentationCore
$player = New-Object System.Windows.Media.MediaPlayer
$stdin = [Console]::In
while ($true) {
  $line = $stdin.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  try { $msg = $line | ConvertFrom-Json } catch { continue }
  if ($msg.cmd -eq 'quit') {
    $player.Close()
    break
  }
  if ($msg.cmd -eq 'stop') {
    $player.Stop()
    $player.Close()
    [Console]::Out.WriteLine("STOPPED $($msg.id)")
    [Console]::Out.Flush()
    continue
  }
  if ($msg.cmd -eq 'play') {
    $id = $msg.id
    try {
      $player.Stop()
      $player.Close()
      $player.Volume = [Math]::Max(0.0, [Math]::Min(1.0, [double]$msg.vol))
      $player.Open([Uri]::new($msg.file))
      $deadline = [DateTime]::UtcNow.AddSeconds(5)
      while (-not $player.NaturalDuration.HasTimeSpan -and -not $player.HasAudio -and [DateTime]::UtcNow -lt $deadline) {
        Start-Sleep -Milliseconds 10
      }
      $durMs = if ($player.NaturalDuration.HasTimeSpan) { [int][Math]::Round($player.NaturalDuration.TimeSpan.TotalMilliseconds) } else { 0 }
      $player.Play()
      [Console]::Out.WriteLine("STARTED $id $durMs")
      [Console]::Out.Flush()
    } catch {
      [Console]::Out.WriteLine("ERROR $id $($_.Exception.Message)")
      [Console]::Out.Flush()
    }
  }
}
`;

export function createSystemVoicePlayer(): SystemVoicePlayer | null {
  if (process.platform !== 'win32') return null;

  let child: ChildProcessWithoutNullStreams | null = null;
  let activeJob: {
    id: string;
    file: string;
    timer?: ReturnType<typeof setTimeout>;
    onStarted?: VoiceStarted;
    resolve: () => void;
    reject: (err: Error) => void;
  } | null = null;
  let tempFolder: string | null = null;
  let closed = false;

  const abortErr = () => Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });

  const finishActive = (err?: Error) => {
    const job = activeJob;
    if (!job) return;
    activeJob = null;
    if (job.timer) clearTimeout(job.timer);
    void rm(job.file, { force: true }).catch(() => {});
    if (err) job.reject(err);
    else job.resolve();
  };

  const ensureWorker = () => {
    if (closed) return null;
    if (child && child.exitCode === null && !child.killed) return child;

    const proc = spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_WORKER_SCRIPT],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    child = proc;

    const rl = createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed || !activeJob) return;
      const parts = trimmed.split(' ');
      const tag = parts[0];
      const id = parts[1];
      if (id !== activeJob.id) return;

      if (tag === 'STARTED') {
        const durMs = Number(parts[2]) || 0;
        activeJob.onStarted?.(Date.now(), durMs > 0 ? durMs : undefined);
        const waitMs = durMs > 0 ? durMs + 60 : 1200;
        activeJob.timer = setTimeout(() => finishActive(), waitMs);
      } else if (tag === 'STOPPED') {
        finishActive(abortErr());
      } else if (tag === 'ERROR') {
        finishActive(new Error(parts.slice(2).join(' ') || 'System audio playback failed'));
      }
    });

    proc.once('exit', () => {
      if (child === proc) child = null;
      rl.close();
      finishActive(new Error('System audio worker exited'));
    });

    proc.once('error', (err) => {
      if (child === proc) child = null;
      finishActive(err);
    });

    return proc;
  };

  const sendCommand = (payload: Record<string, unknown>) => {
    const proc = child;
    if (!proc || proc.exitCode !== null || proc.killed || !proc.stdin.writable) return false;
    try {
      proc.stdin.write(JSON.stringify(payload) + '\n');
      return true;
    } catch {
      return false;
    }
  };

  return {
    canReportStart: true,

    warm() {
      ensureWorker();
    },

    interrupt() {
      if (!activeJob) return;
      const id = activeJob.id;
      sendCommand({ cmd: 'stop', id });
      finishActive(abortErr());
    },

    async stop() {
      closed = true;
      this.interrupt();
      const proc = child;
      child = null;
      if (proc && proc.exitCode === null && !proc.killed) {
        try { proc.stdin.write(JSON.stringify({ cmd: 'quit' }) + '\n'); } catch {}
        await new Promise<void>((resolve) => {
          const t = setTimeout(() => {
            try { proc.kill(); } catch {}
            resolve();
          }, 800);
          proc.once('exit', () => {
            clearTimeout(t);
            resolve();
          });
        });
      }
      if (tempFolder) {
        const dir = tempFolder;
        tempFolder = null;
        await rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    },

    async play(audio: Buffer, volume: number, signal: AbortSignal, onStarted?: VoiceStarted): Promise<void> {
      if (closed) throw new Error('Audio player is stopped');
      signal.throwIfAborted();
      this.interrupt();

      const proc = ensureWorker();
      if (!proc) throw new Error('Unable to start Windows audio worker');

      if (!tempFolder) {
        tempFolder = join(tmpdir(), `figure-sysvoice-${process.pid}`);
        await mkdir(tempFolder, { recursive: true });
      }

      const id = randomUUID();
      const ext = detectAudioExtension(audio);
      const file = join(tempFolder, `${id}${ext}`);
      await writeFile(file, audio);

      if (signal.aborted) {
        await rm(file, { force: true }).catch(() => {});
        throw abortErr();
      }

      return new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          if (activeJob?.id === id) {
            sendCommand({ cmd: 'stop', id });
            finishActive(abortErr());
          }
        };
        signal.addEventListener('abort', onAbort, { once: true });

        activeJob = {
          id,
          file,
          onStarted,
          resolve: () => {
            signal.removeEventListener('abort', onAbort);
            resolve();
          },
          reject: (err) => {
            signal.removeEventListener('abort', onAbort);
            reject(err);
          },
        };

        const clampedVol = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 1;
        if (!sendCommand({ cmd: 'play', id, file, vol: clampedVol })) {
          finishActive(new Error('Failed to dispatch audio command'));
        }
      });
    },
  };
}
