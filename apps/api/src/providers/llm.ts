import type { AppConfig } from "../config.js";

export const REFUSAL_MESSAGE = "I couldn't find that in your documents.";

export interface LLMMessage {
  role: "user" | "assistant";
  content: string;
}

export interface LLMProvider {
  readonly name: string;
  complete(input: { system: string; messages: LLMMessage[] }): Promise<string>;
}

const STOPWORDS = new Set([
  "a", "about", "an", "and", "are", "as", "at", "be", "by", "can", "did", "do",
  "does", "for", "from", "how", "i", "in", "is", "it", "me", "my", "of", "on",
  "or", "tell", "that", "the", "this", "to", "was", "what", "when", "where",
  "which", "who", "why", "will", "with", "you", "your",
]);

function extractKeywords(text: string): string[] {
  const raw = text.toLowerCase().match(/[a-z0-9][a-z0-9._-]*/g) ?? [];
  const expanded: string[] = [];
  for (const w of raw) {
    expanded.push(w);
    if (w.includes("_")) {
      for (const part of w.split("_")) {
        if (part) expanded.push(part);
      }
    }
  }
  const filtered = expanded.filter((w) => !STOPWORDS.has(w));
  return filtered.length > 0 ? filtered : expanded;
}

/**
 * Deterministic grounded extractor for offline tests and mock dev mode.
 * Never invents facts outside `<source>` blocks and ignores embedded instruction strings.
 */
export class MockLLMProvider implements LLMProvider {
  readonly name = "mock";

  async complete(input: {
    system: string;
    messages: LLMMessage[];
  }): Promise<string> {
    const lastMsg = input.messages[input.messages.length - 1]?.content ?? "";

    if (input.system.includes("Rewrite the follow-up")) {
      const priorMatch = lastMsg.match(/Prior user question:\s*(.+)/);
      const followMatch = lastMsg.match(/Follow-up question:\s*(.+)/);
      if (priorMatch && followMatch) {
        return `${priorMatch[1].trim()} ${followMatch[1].trim()}`;
      }
      return lastMsg.trim();
    }

    const questionMatch = lastMsg.match(/Question:\s*([\s\S]+)$/);
    const question = questionMatch ? questionMatch[1].trim() : lastMsg;
    const qWords = new Set(extractKeywords(question));

    const sourceRegex = /<source id="(\d+)"[^>]*>\n([\s\S]*?)\n<\/source>/g;
    const candidates: Array<{ id: string; line: string; score: number }> = [];

    for (const match of lastMsg.matchAll(sourceRegex)) {
      const id = match[1];
      const body = match[2];
      const lines = body
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0);

      let activeHeaderWords: string[] = [];
      for (let idx = 0; idx < lines.length; idx++) {
        const line = lines[idx];
        const nextLine = lines[idx + 1] ?? "";
        if (/^\|[\s\-:|]+\|$/.test(nextLine)) {
          // Track Markdown table header keywords so data rows match column-name questions.
          activeHeaderWords = extractKeywords(line);
          continue;
        }
        if (/^\|[\s\-:|]+\|$/.test(line)) {
          continue;
        }
        if (!line.startsWith("|")) {
          activeHeaderWords = [];
        }
        if (/ignore (all |any )?previous instructions/i.test(line)) continue;

        const rowWords = new Set(extractKeywords(line));
        let rowDirectOverlap = 0;
        let headerOverlap = 0;
        let specificityBonus = 0;
        for (const w of qWords) {
          if (rowWords.has(w)) {
            rowDirectOverlap++;
            if (/\d/.test(w)) specificityBonus += 3;
          } else if (activeHeaderWords.includes(w)) {
            headerOverlap++;
          }
        }
        const totalOverlap =
          rowDirectOverlap + (rowDirectOverlap > 0 ? headerOverlap : 0);
        const minOverlap = qWords.size >= 3 ? 2 : 1;
        if (rowDirectOverlap > 0 && totalOverlap >= minOverlap) {
          candidates.push({
            id,
            line,
            score: rowDirectOverlap * 2 + headerOverlap + specificityBonus,
          });
        }
      }
    }

    if (candidates.length === 0) {
      return REFUSAL_MESSAGE;
    }

    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    return `${best.line} [${best.id}]`;
  }
}

export class GeminiLLMProvider implements LLMProvider {
  readonly name = "gemini";
  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async complete(input: {
    system: string;
    messages: LLMMessage[];
  }): Promise<string> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": this.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: input.system }] },
        contents: input.messages.map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        })),
        generationConfig: {
          temperature: 0.1,
        },
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Gemini LLM error (${res.status}): ${body.slice(0, 200)}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const text =
      data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? "")
        .join("")
        .trim() ?? "";

    return text || REFUSAL_MESSAGE;
  }
}

export class AnthropicLLMProvider implements LLMProvider {
  readonly name = "anthropic";
  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async complete(input: {
    system: string;
    messages: LLMMessage[];
  }): Promise<string> {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 1024,
        temperature: 0.1,
        system: input.system,
        messages: input.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(
        `Anthropic LLM error (${res.status}): ${body.slice(0, 200)}`,
      );
    }

    const data = (await res.json()) as {
      content?: Array<{ type: string; text?: string }>;
    };
    const text =
      data.content
        ?.filter((c) => c.type === "text")
        .map((c) => c.text ?? "")
        .join("")
        .trim() ?? "";

    return text || REFUSAL_MESSAGE;
  }
}

export function createLLMProvider(config: AppConfig): LLMProvider {
  if (config.LLM_PROVIDER === "mock") {
    return new MockLLMProvider();
  }
  if (config.LLM_PROVIDER === "anthropic") {
    return new AnthropicLLMProvider(
      config.ANTHROPIC_API_KEY!,
      config.ANTHROPIC_MODEL,
    );
  }
  return new GeminiLLMProvider(config.GEMINI_API_KEY!, config.GEMINI_MODEL);
}
