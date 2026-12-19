const ALLOWED_MODELS = new Set(["gemini-3.5-flash-lite"]);
const ALLOWED_MIME = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
]);
const MAX_BASE64_CHARS = 5_500_000; // Safer under Netlify's 6 MB buffered payload ceiling

function jsonResponse(statusCode, payload) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
    body: JSON.stringify(payload),
  };
}

export async function handler(event) {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Method not allowed." });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return jsonResponse(500, {
      error:
        "Server API key is not configured. Add GEMINI_API_KEY in Netlify Keys and secrets / Environment variables.",
    });
  }

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return jsonResponse(400, { error: "Invalid JSON request body." });
  }

  const notes = String(body.notes || "").trim();
  const level = String(body.level || "Beginner").slice(0, 40);
  const language = String(body.language || "English").slice(0, 40);
  const model = ALLOWED_MODELS.has(body.model)
    ? body.model
    : "gemini-3.5-flash-lite";
  const file = body.file || null;

  if (!notes && !file) {
    return jsonResponse(400, {
      error: "Enter a topic, paste notes, or attach a file.",
    });
  }

  if (file) {
    if (
      typeof file !== "object" ||
      !ALLOWED_MIME.has(file.mimeType) ||
      typeof file.data !== "string" ||
      !file.data.length ||
      file.data.length > MAX_BASE64_CHARS
    ) {
      return jsonResponse(415, {
        error:
          "Unsupported or oversized file. Use PDF, PNG, JPG, or WebP under ~4 MB.",
      });
    }
  }

  const prompt = [
    `You are YourTutor, a patient visual teacher. Teach the learner at level: ${level}. Use language: ${language}.`,
    "Create a clear, accurate whiteboard lesson based ONLY on the supplied topic/notes/document.",
    "If source material is provided, do not invent facts that it does not support. Explain difficult terms simply.",
    "Return ONLY a JSON array, 7 to 12 steps. Allowed step formats:",
    '{"action":"title","text":"Short lesson title"}',
    '{"action":"write","text":"A short board line, maximum 9 words","voice":"A friendly spoken explanation, 1 or 2 sentences"}',
    '{"action":"highlight","targetWord":"Exact word appearing in a previous write step","voice":"Why this word matters"}',
    '{"action":"draw","svgPaths":["M 20 20 L 100 20 L 60 90 Z"],"voice":"Explain the diagram"}',
    '{"action":"erase","voice":"Let\'s clear space for the next idea"}',
    "Keep board text concise. Include at least one simple diagram when useful. Use erase only when the board would become crowded. Do not include markdown or any text outside the JSON array.",
  ].join("\n");

  const parts = [{ text: prompt }];
  if (notes) {
    parts.push({
      text: "Learner's topic and notes:\n" + notes.slice(0, 12000),
    });
  }
  if (file) {
    parts.push({ inlineData: { mimeType: file.mimeType, data: file.data } });
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  try {
    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: {
          responseMimeType: "application/json",
        },
      }),
    });

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      return jsonResponse(upstream.status, {
        error:
          data?.error?.message ||
          `Gemini request failed (HTTP ${upstream.status}).`,
      });
    }

    return jsonResponse(200, data);
  } catch (err) {
    return jsonResponse(502, {
      error: err?.message || "Failed to reach Gemini API from Netlify Function.",
    });
  }
}
