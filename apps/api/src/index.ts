import { getConfig } from "./config.js";
import { openDatabase } from "./db/index.js";
import { createApp } from "./app.js";
import { createEmbeddingProvider } from "./providers/embeddings.js";
import { createLLMProvider } from "./providers/llm.js";

const config = getConfig();
const db = openDatabase(config.DATABASE_PATH);
const embeddingProvider = createEmbeddingProvider(config);
const llmProvider = createLLMProvider(config);

const cookieSecure =
  config.NODE_ENV === "production" && config.WEB_ORIGIN.startsWith("https://");

const app = createApp({
  db,
  uploadDir: config.UPLOAD_DIR,
  webOrigin: config.WEB_ORIGIN,
  isProd: cookieSecure,
  embeddingProvider,
  llmProvider,
});

app.listen(config.PORT, () => {
  console.log(
    `API listening on http://localhost:${config.PORT} (${config.NODE_ENV}, embeddings=${embeddingProvider.name}, llm=${llmProvider.name})`,
  );
});
