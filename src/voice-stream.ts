/**
 * Clean-room MIT implementation of streaming speech extraction and sentence chunking.
 * Copyright (c) 2026 as124da1231. Released under the MIT License.
 */
import type { OutputTap } from 'cortico/core/types.ts';

export type VoiceKind = 'say' | 'ask';

export interface VoiceStreamOptions {
  synchronized?: boolean;
  chunk: (text: string, kind: VoiceKind, callId: string) => void;
  finish: (kind: VoiceKind, callId: string) => void;
  interrupt: () => void;
}

const MAX_SPEECH_CHARS = 800;
const MAX_CHUNK_CHARS = 96;
const SENTENCE_END_RX = /[。！？!?；;\n]/u;
const CLAUSE_BREAK_RX = /[，、,：:\s]/u;

function stripStageTags(input: string): string {
  return input
    .replace(/【[^】]*】/gu, '')
    .replace(/＜[^＞]*＞/gu, '')
    .replace(/<[^<>]*>/gu, '');
}

function splitLongPiece(piece: string): string[] {
  const out: string[] = [];
  let rest = piece.trim();
  while (rest.length > MAX_CHUNK_CHARS) {
    let cut = -1;
    for (let i = MAX_CHUNK_CHARS - 1; i >= Math.floor(MAX_CHUNK_CHARS / 2); i--) {
      if (CLAUSE_BREAK_RX.test(rest[i])) {
        cut = i + 1;
        break;
      }
    }
    if (cut <= 0) cut = MAX_CHUNK_CHARS;
    const head = rest.slice(0, cut).trim();
    if (head) out.push(head);
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

export function speechSentences(rawText: string): string[] {
  if (typeof rawText !== 'string' || !rawText) return [];
  const cleaned = stripStageTags(rawText).trim().slice(0, MAX_SPEECH_CHARS);
  if (!cleaned) return [];

  const result: string[] = [];
  let buf = '';
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    buf += ch;
    if (SENTENCE_END_RX.test(ch)) {
      const next = cleaned[i + 1];
      if (next && SENTENCE_END_RX.test(next)) continue;
      const trimmed = buf.trim();
      if (trimmed) result.push(...splitLongPiece(trimmed));
      buf = '';
    }
  }
  const tail = buf.trim();
  if (tail) result.push(...splitLongPiece(tail));
  return result;
}

/**
 * Incremental top-level JSON string field decoder + stage-tag filter + sentence emitter.
 */
class TopLevelStringFieldScanner {
  private readonly targetKey: string;
  private readonly onSentence: (piece: string) => void;

  private depth = 0;
  private inString = false;
  private stringRole: 'key' | 'target-value' | 'other' = 'other';
  private expectKey = false;
  private afterKey = false;
  private afterColon = false;
  private currentKey = '';
  private targetClosed = false;

  private escMode: 'none' | 'slash' | 'unicode' = 'none';
  private unicodeBuf = '';

  private tagCloseChar: '' | '】' | '＞' | '>' = '';
  private emittedChars = 0;
  private textBuf = '';

  constructor(targetKey: string, onSentence: (piece: string) => void) {
    this.targetKey = targetKey;
    this.onSentence = onSentence;
  }

  feed(delta: string): void {
    if (!delta || this.targetClosed) return;
    for (let i = 0; i < delta.length; i++) {
      const ch = delta[i];
      if (this.inString) {
        this.consumeStringChar(ch);
      } else {
        this.consumeStructureChar(ch);
      }
      if (this.targetClosed) break;
    }
  }

  flushRemaining(): void {
    const rem = this.textBuf.trim();
    this.textBuf = '';
    if (!rem) return;
    for (const piece of splitLongPiece(rem)) {
      this.onSentence(piece);
    }
  }

  hasEmittedAny(): boolean {
    return this.emittedChars > 0;
  }

  private consumeStructureChar(ch: string): void {
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') return;
    if (ch === '{') {
      this.depth++;
      if (this.depth === 1) {
        this.expectKey = true;
        this.afterKey = false;
        this.afterColon = false;
      } else {
        this.afterColon = false;
      }
    } else if (ch === '[') {
      this.depth++;
      this.afterColon = false;
    } else if (ch === '}' || ch === ']') {
      this.depth = Math.max(0, this.depth - 1);
      this.expectKey = false;
      this.afterKey = false;
      this.afterColon = false;
    } else if (ch === ':' && this.depth === 1 && this.afterKey) {
      this.afterKey = false;
      this.afterColon = true;
    } else if (ch === ',' && this.depth === 1) {
      this.expectKey = true;
      this.afterKey = false;
      this.afterColon = false;
    } else if (ch === '"') {
      this.inString = true;
      this.escMode = 'none';
      this.unicodeBuf = '';
      if (this.depth === 1 && this.expectKey) {
        this.stringRole = 'key';
        this.currentKey = '';
        this.expectKey = false;
      } else if (this.depth === 1 && this.afterColon && this.currentKey === this.targetKey) {
        this.stringRole = 'target-value';
        this.afterColon = false;
      } else {
        this.stringRole = 'other';
        if (this.depth === 1) this.afterColon = false;
      }
    } else if (this.depth === 1 && this.afterColon) {
      this.afterColon = false;
    }
  }

  private consumeStringChar(ch: string): void {
    if (this.escMode === 'slash') {
      if (ch === 'u') {
        this.escMode = 'unicode';
        this.unicodeBuf = '';
        return;
      }
      this.escMode = 'none';
      const decoded =
        ch === 'n' ? '\n' :
        ch === 'r' ? '\r' :
        ch === 't' ? '\t' :
        ch === 'b' ? '\b' :
        ch === 'f' ? '\f' : ch;
      this.appendDecodedChar(decoded);
      return;
    }

    if (this.escMode === 'unicode') {
      this.unicodeBuf += ch;
      if (this.unicodeBuf.length === 4) {
        const code = Number.parseInt(this.unicodeBuf, 16);
        this.escMode = 'none';
        this.unicodeBuf = '';
        if (Number.isFinite(code)) {
          this.appendDecodedChar(String.fromCharCode(code));
        }
      }
      return;
    }

    if (ch === '\\') {
      this.escMode = 'slash';
      return;
    }

    if (ch === '"') {
      this.inString = false;
      if (this.stringRole === 'key') {
        this.afterKey = true;
      } else if (this.stringRole === 'target-value') {
        this.targetClosed = true;
        this.flushRemaining();
      }
      this.stringRole = 'other';
      return;
    }

    this.appendDecodedChar(ch);
  }

  private appendDecodedChar(ch: string): void {
    if (this.stringRole === 'key') {
      this.currentKey += ch;
      return;
    }
    if (this.stringRole !== 'target-value') return;

    if (this.tagCloseChar) {
      if (ch === this.tagCloseChar) {
        this.tagCloseChar = '';
      }
      return;
    }
    if (ch === '【') {
      this.tagCloseChar = '】';
      return;
    }
    if (ch === '＜') {
      this.tagCloseChar = '＞';
      return;
    }
    if (ch === '<') {
      this.tagCloseChar = '>';
      return;
    }

    if (this.emittedChars >= MAX_SPEECH_CHARS) return;
    if (!this.textBuf && /\s/u.test(ch)) return;

    this.textBuf += ch;
    this.emittedChars++;

    if (SENTENCE_END_RX.test(ch)) {
      const sentence = this.textBuf.trim();
      this.textBuf = '';
      if (sentence) {
        for (const piece of splitLongPiece(sentence)) {
          this.onSentence(piece);
        }
      }
    } else if (this.textBuf.length >= MAX_CHUNK_CHARS) {
      const pieces = splitLongPiece(this.textBuf);
      if (pieces.length > 1) {
        for (let i = 0; i < pieces.length - 1; i++) {
          this.onSentence(pieces[i]);
        }
        this.textBuf = pieces[pieces.length - 1];
      } else if (pieces.length === 1 && pieces[0].length >= MAX_CHUNK_CHARS) {
        this.onSentence(pieces[0]);
        this.textBuf = '';
      }
    }
  }
}

interface TrackedCall {
  itemId: string;
  callId: string;
  name: string;
  field?: string;
  kind: VoiceKind;
  scanner?: TopLevelStringFieldScanner;
  fedRaw: string;
  emittedTexts: string[];
  emittedCount: number;
  finished: boolean;
}

export function createVoiceStream(options: VoiceStreamOptions): OutputTap {
  const syncMode = options.synchronized === true;
  const byItemId = new Map<string, TrackedCall>();
  const byOutputIndex = new Map<number, TrackedCall>();
  const finishedCalls = new Set<string>();

  let quieted = false;
  let abortedOrFailed = false;

  const resetRound = () => {
    byItemId.clear();
    byOutputIndex.clear();
    quieted = false;
    abortedOrFailed = false;
  };

  const classifyTool = (name: unknown): { kind: VoiceKind; field?: string } | 'quiet' | null => {
    if (name === 'pet_quiet' || name === 'live2d_pet_quiet') return 'quiet';
    if (syncMode) {
      if (name === 'figure_speak') return { kind: 'say', field: 'text' };
      return null;
    }
    if (name === 'pet_say' || name === 'live2d_pet_say') return { kind: 'say', field: 'script' };
    if (name === 'pet_ask' || name === 'live2d_pet_ask') return { kind: 'ask' };
    return null;
  };

  const registerCall = (item: any, outputIndex?: number): TrackedCall | null => {
    const info = classifyTool(item?.name);
    if (!info || info === 'quiet') return null;
    const itemId = typeof item?.id === 'string' && item.id ? item.id : `idx-${outputIndex ?? 0}`;
    const callId = typeof item?.call_id === 'string' && item.call_id ? item.call_id : itemId;
    const existing = byItemId.get(itemId) ?? (typeof outputIndex === 'number' ? byOutputIndex.get(outputIndex) : undefined);
    if (existing) return existing;

    const tracked: TrackedCall = {
      itemId,
      callId,
      name: String(item.name),
      field: info.field,
      kind: info.kind,
      fedRaw: '',
      emittedTexts: [],
      emittedCount: 0,
      finished: false,
    };
    if (info.field) {
      tracked.scanner = new TopLevelStringFieldScanner(info.field, (piece) => {
        if (quieted || abortedOrFailed || finishedCalls.has(tracked.callId)) return;
        tracked.emittedCount++;
        tracked.emittedTexts.push(piece);
        options.chunk(piece, tracked.kind, tracked.callId);
      });
    }
    byItemId.set(itemId, tracked);
    if (typeof outputIndex === 'number') byOutputIndex.set(outputIndex, tracked);
    return tracked;
  };

  const completeCallWithArgs = (tracked: TrackedCall, rawArgs: unknown) => {
    if (quieted || abortedOrFailed || tracked.finished || finishedCalls.has(tracked.callId)) return;

    if (tracked.kind === 'say' && tracked.scanner) {
      if (typeof rawArgs === 'string' && rawArgs) {
        if (!tracked.fedRaw) {
          tracked.fedRaw = rawArgs;
          tracked.scanner.feed(rawArgs);
        } else if (rawArgs.startsWith(tracked.fedRaw)) {
          const rest = rawArgs.slice(tracked.fedRaw.length);
          tracked.fedRaw = rawArgs;
          if (rest) tracked.scanner.feed(rest);
        } else if (tracked.field) {
          try {
            const parsed = JSON.parse(rawArgs);
            const full = typeof parsed?.[tracked.field] === 'string' ? parsed[tracked.field] : '';
            const allSentences = speechSentences(full);
            const alreadyJoined = tracked.emittedTexts.join('');
            let acc = '';
            for (const s of allSentences) {
              acc += s;
              if (acc.length > alreadyJoined.length) {
                tracked.emittedCount++;
                tracked.emittedTexts.push(s);
                options.chunk(s, 'say', tracked.callId);
              }
            }
            tracked.finished = true;
            finishedCalls.add(tracked.callId);
            if (tracked.emittedCount > 0) options.finish('say', tracked.callId);
            return;
          } catch {
            // Fall through to flushRemaining
          }
        }
      }
      tracked.scanner.flushRemaining();
      tracked.finished = true;
      finishedCalls.add(tracked.callId);
      if (tracked.emittedCount > 0) {
        options.finish('say', tracked.callId);
      }
      return;
    }

    if (tracked.kind === 'ask' && typeof rawArgs === 'string' && rawArgs.length <= 64 * 1024) {
      let parsed: any;
      try {
        parsed = JSON.parse(rawArgs);
      } catch {
        return;
      }
      const question = typeof parsed?.question === 'string' ? parsed.question : '';
      const qSentences = speechSentences(question);
      const rawOpts = Array.isArray(parsed?.options) ? parsed.options : [];
      const validOpts = rawOpts
        .filter((o: unknown): o is string => typeof o === 'string' && Boolean(o.trim()))
        .slice(0, 3)
        .map((o: string) => o.trim());

      for (const s of qSentences) {
        tracked.emittedCount++;
        options.chunk(s, 'ask', tracked.callId);
      }
      if (validOpts.length > 0) {
        for (const s of speechSentences(`可选，${validOpts.join('、')}。`)) {
          tracked.emittedCount++;
          options.chunk(s, 'ask', tracked.callId);
        }
      }
      tracked.finished = true;
      finishedCalls.add(tracked.callId);
      if (tracked.emittedCount > 0) {
        options.finish('ask', tracked.callId);
      }
    }
  };

  return {
    externalizes: () => false,

    onEvent(event: any) {
      if (!event || typeof event.type !== 'string') return;
      const type = event.type;

      if (type === 'response.created') {
        resetRound();
        return;
      }

      if (type === 'response.failed' || type === 'response.cancelled' || type === 'response.incomplete') {
        if (!abortedOrFailed) {
          abortedOrFailed = true;
          quieted = true;
          options.interrupt();
        }
        return;
      }

      if (quieted || abortedOrFailed) return;

      if (type === 'response.output_item.added') {
        const item = event.item;
        if (item?.type !== 'function_call') return;
        const cls = classifyTool(item.name);
        if (cls === 'quiet') {
          quieted = true;
          options.interrupt();
          return;
        }
        const tracked = registerCall(item, event.output_index);
        if (tracked?.scanner && typeof item.arguments === 'string' && item.arguments) {
          tracked.fedRaw += item.arguments;
          tracked.scanner.feed(item.arguments);
        }
        return;
      }

      if (type === 'response.function_call_arguments.delta') {
        const tracked =
          (typeof event.item_id === 'string' ? byItemId.get(event.item_id) : undefined) ??
          (typeof event.output_index === 'number' ? byOutputIndex.get(event.output_index) : undefined);
        if (tracked?.scanner && typeof event.delta === 'string') {
          tracked.fedRaw += event.delta;
          tracked.scanner.feed(event.delta);
        }
        return;
      }

      if (type === 'response.function_call_arguments.done') {
        const tracked =
          (typeof event.item_id === 'string' ? byItemId.get(event.item_id) : undefined) ??
          (typeof event.output_index === 'number' ? byOutputIndex.get(event.output_index) : undefined);
        if (tracked) {
          completeCallWithArgs(tracked, event.arguments);
        }
        return;
      }

      if (type === 'response.output_item.done') {
        const item = event.item;
        if (item?.type !== 'function_call') return;
        const cls = classifyTool(item.name);
        if (cls === 'quiet') {
          quieted = true;
          options.interrupt();
          return;
        }
        const tracked = registerCall(item, event.output_index);
        if (tracked) {
          completeCallWithArgs(tracked, item.arguments);
        }
      }
    },

    onAbort() {
      if (!abortedOrFailed) {
        abortedOrFailed = true;
        quieted = true;
        options.interrupt();
      }
    },

    onRoundEnd() {
      for (const tracked of byItemId.values()) {
        if (!quieted && !abortedOrFailed && !tracked.finished && tracked.kind === 'say' && tracked.scanner) {
          tracked.scanner.flushRemaining();
          tracked.finished = true;
          finishedCalls.add(tracked.callId);
          if (tracked.emittedCount > 0) {
            options.finish('say', tracked.callId);
          }
        }
      }
      resetRound();
    },
  };
}
