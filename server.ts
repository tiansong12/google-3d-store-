import 'dotenv/config';
import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.APP_PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const DATA_DIR = path.resolve(__dirname, 'data');
const STORES_FILE = path.join(DATA_DIR, 'stores-vault.json');

interface ServerStoreRecord {
  meta: {
    id: string;
    name: string;
    updatedAt?: string;
    [key: string]: unknown;
  };
  layout: {
    floorplan?: {
      referenceImageDataUrl?: string;
      [key: string]: unknown;
    };
    shelves: unknown[];
    cells: unknown[];
    skus: unknown[];
    [key: string]: unknown;
  };
  sales: unknown[];
  isCloudSynced?: boolean;
}

const serverStores = new Map<string, ServerStoreRecord>();
let persistQueue: Promise<void> = Promise.resolve();

async function loadServerStoresFromDisk(): Promise<void> {
  try {
    const raw = await fs.readFile(STORES_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item?.meta?.id && item?.layout && Array.isArray(item.layout.shelves)) {
          serverStores.set(String(item.meta.id), item as ServerStoreRecord);
        }
      }
    }
  } catch {
    // First startup — no file yet
  }
}

function flushServerStoresToDisk(): void {
  persistQueue = persistQueue
    .then(async () => {
      await fs.mkdir(DATA_DIR, { recursive: true });
      const list = Array.from(serverStores.values());
      const tmp = `${STORES_FILE}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(list), 'utf-8');
      await fs.rename(tmp, STORES_FILE);
    })
    .catch((err) => {
      console.warn('[store3d] failed to persist stores vault:', err);
    });
}

function isValidStoreId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{2,80}$/.test(id);
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('服务端未配置 GEMINI_API_KEY，无法调用 AI 识图推理接口。');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientOverloadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|temporarily/i.test(msg);
}

const LAYOUT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    widthMeters: {
      type: Type.NUMBER,
      description: '估算或校准后的门店宽度（X轴，米，范围 4~30）',
    },
    depthMeters: {
      type: Type.NUMBER,
      description: '估算或校准后的门店进深（Z轴，米，范围 4~30）',
    },
    entranceSide: {
      type: Type.STRING,
      description: '主入口方位：south | north | east | west',
    },
    reasoning: {
      type: Type.STRING,
      description: '用简短中文概括识别到的空间户型、货架布局特点以及建议人工微调之处',
    },
    shelves: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: {
            type: Type.STRING,
            description: '简短货架名称，如 A区靠墙架 / 中心圆形岛台 / 入口弧形端头',
          },
          zone: {
            type: Type.STRING,
            description: '所属区域名称，如 靠墙区 / 中庭圆岛区 / 入口端头区',
          },
          type: { type: Type.STRING, description: 'wall | island | endcap' },
          shape: { type: Type.STRING, description: 'rect | round | arc' },
          posX: { type: Type.NUMBER, description: '中心 X 坐标（米，范围约 [-width/2, width/2]）' },
          posZ: { type: Type.NUMBER, description: '中心 Z 坐标（米，范围约 [-depth/2, depth/2]）' },
          rotationDeg: {
            type: Type.NUMBER,
            description:
              '绕 Y 轴旋转角度（单位：度，0=正面朝南/+Z，180=正面朝北/-Z，90=朝东/+X，-90=朝西/-X）',
          },
          radius: {
            type: Type.NUMBER,
            description: 'round 或 arc 造型外半径（米，约 0.8~2.4），rect 填 0',
          },
          rows: { type: Type.INTEGER, description: '层数（2~6）' },
          cols: { type: Type.INTEGER, description: '列数或圆形/弧形扇区数（3~12）' },
        },
        required: ['name', 'type', 'shape', 'posX', 'posZ', 'rotationDeg', 'rows', 'cols'],
      },
    },
  },
  required: ['widthMeters', 'depthMeters', 'entranceSide', 'reasoning', 'shelves'],
};

async function createServer() {
  await loadServerStoresFromDisk();

  const app = express();
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      syncedStoreCount: serverStores.size,
    });
  });

  /**
   * Multi-store shared vault endpoints so self-built stores & floorplans
   * are immediately visible across devices when sharing H5 links.
   */
  app.get('/api/stores', (_req, res) => {
    const stores = Array.from(serverStores.values()).sort((a, b) => {
      const ta = String(a.meta?.updatedAt || '');
      const tb = String(b.meta?.updatedAt || '');
      return tb.localeCompare(ta);
    });
    res.json({ stores });
  });

  app.get('/api/stores/:storeId', (req, res) => {
    const { storeId } = req.params;
    if (!isValidStoreId(storeId)) {
      res.status(400).json({ error: '无效的门店 ID' });
      return;
    }
    const found = serverStores.get(storeId);
    if (!found) {
      res.status(404).json({ error: '未找到该门店数据' });
      return;
    }
    res.json({ store: found });
  });

  app.put('/api/stores/:storeId', (req, res) => {
    const { storeId } = req.params;
    if (!isValidStoreId(storeId)) {
      res.status(400).json({ error: '无效的门店 ID' });
      return;
    }
    const incoming = req.body?.store as ServerStoreRecord | undefined;
    if (
      !incoming ||
      !incoming.meta ||
      !incoming.layout ||
      !Array.isArray(incoming.layout.shelves) ||
      !Array.isArray(incoming.layout.cells)
    ) {
      res.status(400).json({ error: '门店数据结构不完整' });
      return;
    }

    // Keep disk usage reasonable: cap individual underlay image string to 900KB
    const refImg = incoming.layout.floorplan?.referenceImageDataUrl;
    const sanitizedFloorplan = incoming.layout.floorplan
      ? {
          ...incoming.layout.floorplan,
          referenceImageDataUrl:
            typeof refImg === 'string' && refImg.length <= 900_000 ? refImg : undefined,
        }
      : undefined;

    const record: ServerStoreRecord = {
      ...incoming,
      meta: {
        ...incoming.meta,
        id: storeId,
        updatedAt:
          typeof incoming.meta.updatedAt === 'string'
            ? incoming.meta.updatedAt
            : new Date().toISOString(),
      },
      layout: {
        ...incoming.layout,
        storeId,
        floorplan: sanitizedFloorplan,
      },
      sales: Array.isArray(incoming.sales) ? incoming.sales : [],
      isCloudSynced: true,
    };

    // Guard against unbounded store count
    if (!serverStores.has(storeId) && serverStores.size >= 60) {
      const oldestKey = serverStores.keys().next().value;
      if (oldestKey) serverStores.delete(oldestKey);
    }

    serverStores.set(storeId, record);
    flushServerStoresToDisk();
    res.json({ ok: true, store: record });
  });

  app.delete('/api/stores/:storeId', (req, res) => {
    const { storeId } = req.params;
    if (!isValidStoreId(storeId)) {
      res.status(400).json({ error: '无效的门店 ID' });
      return;
    }
    serverStores.delete(storeId);
    flushServerStoresToDisk();
    res.json({ ok: true });
  });

  /**
   * POST /api/layout/infer
   * Multimodal Gemini inference with exponential backoff retry & automatic fallback
   * across free-tier vision models (gemini-4-hydrogen -> gemini-3.1-flash-lite).
   */
  app.post('/api/layout/infer', async (req, res) => {
    try {
      const {
        imageBase64,
        mimeType,
        widthHintMeters,
        depthHintMeters,
        widthMeters,
        depthMeters,
        storeName,
        userNotes,
        notes,
      } = req.body ?? {};

      if (typeof imageBase64 !== 'string' || imageBase64.length < 32) {
        res.status(400).json({ error: '请上传有效的门店平面图、3ds Max 效果图或实拍照片。' });
        return;
      }

      const safeMime =
        typeof mimeType === 'string' && /^image\/(png|jpeg|jpg|webp|gif)$/i.test(mimeType)
          ? mimeType === 'image/jpg'
            ? 'image/jpeg'
            : mimeType
          : 'image/png';

      const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');

      const rawW = widthHintMeters ?? widthMeters;
      const rawD = depthHintMeters ?? depthMeters;
      const hintWidth =
        typeof rawW === 'number' && Number.isFinite(rawW) && rawW >= 3 && rawW <= 60
          ? rawW
          : undefined;
      const hintDepth =
        typeof rawD === 'number' && Number.isFinite(rawD) && rawD >= 3 && rawD <= 60
          ? rawD
          : undefined;
      const combinedNotes =
        typeof userNotes === 'string' && userNotes.trim()
          ? userNotes.trim()
          : typeof notes === 'string' && notes.trim()
          ? notes.trim()
          : '';

      const ai = getGeminiClient();

      const promptParts = [
        '你是一名资深零售空间规划与3D陈列建模工程师。请仔细分析用户上传的门店平面布局图、CAD图、3ds Max渲染图或现场照片，将其转化为可用于Three.js渲染的结构化门店3D空间布局JSON。',
        '坐标系约定（单位：米）：',
        '- 门店地面中心为原点 (posX=0, posZ=0)。',
        '- X 轴向右为正（范围 [-widthMeters/2, +widthMeters/2]）。',
        '- Z 轴向下/南侧入口方向为正，上方后墙为负 Z（范围 [-depthMeters/2, +depthMeters/2]）。',
        '- rotationDeg 为绕 Y 轴旋转角度（度）：0=正面朝南/+Z，180=正面朝北/-Z，90=正面朝东/+X，-90=正面朝西/-X。',
        '货架造型约定：',
        '- shape="rect"：直排货架（靠墙架 type="wall"、中岛柜 type="island"、端头架 type="endcap"）。',
        '- shape="round"：360度圆形中岛/圆形柱台/圆堆头（type="island"，必须给出合理外半径 radius 约 0.9~2.0 米，cols 表示沿圆周顺时针划分的扇区缸数 4~12）。',
        '- shape="arc"：180度弧形端头/半圆展台（type="endcap"，radius 约 0.8~1.8 米，cols 表示沿弧线划分的缸数 4~8）。',
        '请合理识别图中的每一组陈列货架，避免货架重叠，保持真实可通行过道（至少 0.9~1.4 米）。货架数量控制在 1~18 组，每组 rows 在 2~6 层，cols 在 3~12 列/扇区。',
      ];

      if (hintWidth && hintDepth) {
        promptParts.push(
          `用户已提供参考门店尺寸：宽约 ${hintWidth} 米 × 深约 ${hintDepth} 米，请按此尺寸输出 widthMeters=${hintWidth}, depthMeters=${hintDepth} 并按比例布置货架坐标。`
        );
      } else {
        promptParts.push(
          '用户未提供精确尺寸，请根据常见零售店中店比例估算合理的 widthMeters（6~20米）和 depthMeters（5~16米）。'
        );
      }
      if (typeof storeName === 'string' && storeName.trim()) {
        promptParts.push(`门店名称参考：${storeName.trim().slice(0, 60)}`);
      }
      if (combinedNotes) {
        promptParts.push(`用户补充说明：${combinedNotes.slice(0, 300)}`);
      }

      const contents = {
        parts: [
          {
            inlineData: {
              mimeType: safeMime,
              data: cleanBase64,
            },
          },
          {
            text: promptParts.join('\n'),
          },
        ],
      };

      // Resilient attempt plan: retry primary model once on transient 503, then fall back to flash-lite
      const attempts: { model: string; delayBeforeMs: number; useLowThinking: boolean }[] = [
        { model: 'gemini-4-hydrogen', delayBeforeMs: 0, useLowThinking: true },
        { model: 'gemini-4-hydrogen', delayBeforeMs: 1200, useLowThinking: true },
        { model: 'gemini-3.1-flash-lite', delayBeforeMs: 600, useLowThinking: false },
        { model: 'gemini-3.1-flash-lite', delayBeforeMs: 1800, useLowThinking: false },
      ];

      let rawText = '';
      let usedModel = attempts[0].model;
      let lastError: unknown = null;

      for (const attempt of attempts) {
        if (attempt.delayBeforeMs > 0) {
          await sleep(attempt.delayBeforeMs);
        }
        try {
          const response = await ai.models.generateContent({
            model: attempt.model,
            contents,
            config: {
              responseMimeType: 'application/json',
              responseSchema: LAYOUT_RESPONSE_SCHEMA,
              ...(attempt.useLowThinking
                ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                : {}),
            },
          });
          const candidate = (response.text ?? '').trim();
          if (candidate) {
            rawText = candidate;
            usedModel = attempt.model;
            break;
          }
        } catch (err) {
          lastError = err;
          console.warn(`[api/layout/infer] attempt ${attempt.model} failed:`, err);
          if (!isTransientOverloadError(err)) {
            throw err;
          }
        }
      }

      if (!rawText) {
        if (lastError && isTransientOverloadError(lastError)) {
          res.status(503).json({
            error:
              'AI 识图服务当前处于访问高峰（503 临时拥堵），系统已自动重试并尝试切换备用模型仍暂时繁忙，请等待 10~20 秒后再点击一次识别。',
          });
          return;
        }
        res.status(502).json({ error: 'AI 未返回有效结构化布局数据，请换一张更清晰的平面图重试。' });
        return;
      }

      const parsed = JSON.parse(rawText);
      if (usedModel === 'gemini-3.1-flash-lite' && typeof parsed.reasoning === 'string') {
        parsed.reasoning = `${parsed.reasoning}（主模型高峰拥堵，已自动切换至高速备用视觉模型完成识别）`;
      }
      res.json(parsed);
    } catch (err) {
      console.error('[api/layout/infer] error:', err);
      if (isTransientOverloadError(err)) {
        res.status(503).json({
          error:
            'AI 识图服务当前处于高峰限流（503），请稍等 10~20 秒后重试。无需重新配置 API Key。',
        });
        return;
      }
      const message =
        err instanceof Error ? err.message : 'AI 识图推理失败，请检查网络后重试。';
      res.status(500).json({ error: message });
    }
  });

  if (isProduction) {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[store3d] server listening on http://0.0.0.0:${PORT}`);
  });
}

void createServer();
