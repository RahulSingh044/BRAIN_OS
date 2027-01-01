export const GEMINI_MODELS = "https://generativelanguage.googleapis.com/v1beta/models";
export const geminiHeaders = key => ({ "x-goog-api-key": key });

export function geminiChatBody(messages, { model, format, maxTokens, temperature }) {
  const [first, ...rest] = messages;
  const system = first.role === "system" ? first.content : undefined;
  const contents = (system ? rest : messages).map(({ role, content }) => ({
    role: role === "assistant" ? "model" : "user",
    parts: typeof content === "string" ? [{ text: content }] : content.map(part => {
      if (part.type === "text") return { text: part.text };
      const [type, data] = part.image_url.url.split(",");
      return { inlineData: { mimeType: type.slice(5, -7), data } };
    }),
  }));
  return {
    ...(system && { systemInstruction: { parts: [{ text: system }] } }),
    contents,
    generationConfig: {
      temperature,
      maxOutputTokens: maxTokens,
      ...(format === "json" && { responseMimeType: "application/json" }),
      thinkingConfig: { thinkingLevel: model === "gemini-3.8-flash" ? "LOW" : "MINIMAL" },
    },
  };
}

export function geminiCompletion(data) {
  const candidate = data?.candidates?.[0];
  const text = candidate?.content?.parts?.filter(part => !part.thought && typeof part.text === "string")
    .map(part => part.text).join("");
  const finishReason = candidate?.finishReason;
  const blocked = data?.promptFeedback?.blockReason ||
    ["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY"].includes(finishReason);
  const usage = data?.usageMetadata;
  return {
    choices: [{
      message: { content: text },
      finish_reason: blocked ? "content_filter" : finishReason === "MAX_TOKENS" ? "length" :
        finishReason === "STOP" ? "stop" : finishReason ?? null,
    }],
    usage: usage && {
      prompt_tokens: usage.promptTokenCount,
      completion_tokens: usage.candidatesTokenCount,
      total_tokens: usage.totalTokenCount,
    },
  };
}
