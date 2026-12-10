import { getConfig } from "./config.js";
import { openDatabase } from "./db/index.js";
import { createApp } from "./app.js";
import { createEmbeddingProvider } from "./providers/embeddings.js";

const config = getConfig();
const db = openDatabase(config.DATABASE_PATH);
const embeddingProvider = createEmbeddingProvider(config);

const app = createApp({
  db,
  uploadDir: config.UPLOAD_DIR,
  isProd: config.NODE_ENV === "production",
  embeddingProvider,
});

app.listen(config.PORT, () => {
  console.log(
    `API listening on http://localhost:${config.PORT} (${config.NODE_ENV}, embeddings=${embeddingProvider.name})`,
  );
});
