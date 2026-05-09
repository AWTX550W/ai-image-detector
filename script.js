// AI Image Detector v5 - 三条死规则

const uploadArea = document.getElementById('upload-area');
const fileInput = document.getElementById('file-input');
const errorMsg = document.getElementById('error-msg');
const previewSection = document.getElementById('preview-section');
const previewImg = document.getElementById('preview-img');
const previewFilename = document.getElementById('preview-filename');
const detectBtn = document.getElementById('detect-btn');
const reSelectBtn = document.getElementById('re-select-btn');
const loading = document.getElementById('loading');
const loadingDetail = document.getElementById('loading-detail');
const result = document.getElementById('result');
const resultImg = document.getElementById('result-img');
const resultBadge = document.getElementById('result-badge');
const confidenceFill = document.getElementById('confidence-fill');
const resultDetail = document.getElementById('result-detail');
const techDetailText = document.getElementById('tech-detail-text');
const clearResultBtn = document.getElementById('clear-result');
const historySection = document.getElementById('history-section');
const historyList = document.getElementById('history-list');
const clearHistoryBtn = document.getElementById('clear-history');

let currentFile = null;

uploadArea.addEventListener('click', () => fileInput.click());
uploadArea.addEventListener('dragover', e => { e.preventDefault(); uploadArea.classList.add('drag-over'); });
uploadArea.addEventListener('dragleave', () => uploadArea.classList.remove('drag-over'));
uploadArea.addEventListener('drop', e => {
    e.preventDefault();
    uploadArea.classList.remove('drag-over');
    if (e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
});
fileInput.addEventListener('change', () => { if (fileInput.files.length) handleFile(fileInput.files[0]); });
clearResultBtn.addEventListener('click', resetToUpload);
clearHistoryBtn.addEventListener('click', clearHistory);
detectBtn.addEventListener('click', () => { if (currentFile) analyzeImage(currentFile); });
reSelectBtn.addEventListener('click', resetToUpload);

const MAX_SIZE = 10 * 1024 * 1024;
const ALLOWED = ['image/jpeg', 'image/png', 'image/webp'];

function handleFile(file) {
    hideError();
    if (!ALLOWED.includes(file.type)) return showError('不支持的文件格式，请上传 JPG / PNG / WebP');
    if (file.size > MAX_SIZE) return showError('文件大小超过 10MB 限制');
    currentFile = file;
    previewImg.src = URL.createObjectURL(file);
    previewFilename.textContent = file.name;
    uploadArea.classList.add('hidden');
    previewSection.classList.remove('hidden');
    result.classList.add('hidden');
}

function resetToUpload() {
    currentFile = null;
    fileInput.value = '';
    uploadArea.classList.remove('hidden');
    previewSection.classList.add('hidden');
    result.classList.add('hidden');
}

function showError(msg) { errorMsg.textContent = msg; errorMsg.classList.remove('hidden'); }
function hideError() { errorMsg.classList.add('hidden'); }

// ---- Core ----
async function analyzeImage(file) {
    previewSection.classList.add('hidden');
    loading.classList.remove('hidden');
    result.classList.add('hidden');
    loadingDetail.textContent = '读取图片...';

    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.crossOrigin = 'anonymous';

    img.onload = () => {
        loadingDetail.textContent = '分析中（本地运算，不上传云端）...';
        setTimeout(() => {
            try {
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d');
                const size = 512;
                canvas.width = size;
                canvas.height = size;
                ctx.drawImage(img, 0, 0, size, size);
                const imageData = ctx.getImageData(0, 0, size, size);
                URL.revokeObjectURL(objectUrl);
                const analysis = detectAIImage(imageData, file);
                showResult(file, analysis);
                saveToHistory(file, analysis);
            } catch (e) {
                showError('分析失败：' + e.message);
            } finally {
                loading.classList.add('hidden');
            }
        }, 50);
    };
    img.onerror = () => { showError('无法读取图片文件'); loading.classList.add('hidden'); };
    img.src = objectUrl;
}

// ========================================================================
// v5 DETECTION ENGINE - 三条死规则
// ========================================================================
// 规则1（保护真实照片）：噪声自然 + 纹理多样 + 边缘正常，满足任意2条 → AI概率 ≤40%
// 规则2（AI双保险）：棋盘格≥70% AND (纹理重复≥70% OR 细节重复≥70%) → 才允许≥65%
// 规则3（结果对应特征）：根据特征情况输出不同区间，不准所有图卡在同一个数
// ========================================================================

function detectAIImage(imageData, file) {
    const { data, width, height } = imageData;

    const detectors = [
        { name: '棋盘格伪影', fn: () => detectCheckerboard(data, width, height) },
        { name: '噪声特征', fn: () => detectNoiseAnomaly(data, width, height) },
        { name: '高频分布', fn: () => detectFrequencyAnomaly(data, width, height) },
        { name: '纹理重复', fn: () => detectTextureRepetition(data, width, height) },
        { name: '细节重复', fn: () => detectDetailRepetition(data, width, height) },
        { name: '边缘分析', fn: () => detectEdgeArtifact(data, width, height) },
        { name: '色带量化', fn: () => detectPosterization(data) },
        { name: '压缩特征', fn: () => detectCompression(data, width, height) },
        { name: '颜色分布', fn: () => detectColorAnomaly(data) },
        { name: '对称特征', fn: () => detectSymmetryAnomaly(data, width, height) },
        { name: '文件特征', fn: () => detectFileSignature(file) },
    ];

    const results = detectors.map(d => {
        const r = d.fn();
        return {
            name: d.name,
            prob: r.prob,
            direction: r.direction || (r.prob >= 0.5 ? 'ai' : 'real'),
            strength: r.strength || (r.prob >= 0.7 ? 'strong' : r.prob >= 0.4 ? 'medium' : 'weak'),
            reason: r.reason,
        };
    });

    // 提取关键特征
    const checkerboard = results.find(r => r.name === '棋盘格伪影');
    const texture = results.find(r => r.name === '纹理重复');
    const detail = results.find(r => r.name === '细节重复');
    const noise = results.find(r => r.name === '噪声特征');
    const edge = results.find(r => r.name === '边缘分析');

    // ---- 规则1：保护真实照片 ----
    let realCondCount = 0;
    if (noise.direction === 'real' && noise.prob >= 0.6) realCondCount++;   // 噪声分布自然
    if (texture.prob < 0.4) realCondCount++;                                            // 纹理分布多样（不重复）
    if (edge.direction === 'real' && edge.prob >= 0.6) realCondCount++;        // 边缘细节正常
    const rule1 = realCondCount >= 2;

    // ---- 规则2：AI必须双保险 ----
    const rule2 = checkerboard.prob >= 0.7 && (texture.prob >= 0.7 || detail.prob >= 0.7);

    // ---- 计算特征得分 ----
    const aiResults = results.filter(r => r.direction === 'ai');
    const realResults = results.filter(r => r.direction === 'real');

    const avgAI = aiResults.length > 0
        ? aiResults.reduce((s, r) => s + r.prob, 0) / aiResults.length
        : 0.1;
    const avgReal = realResults.length > 0
        ? realResults.reduce((s, r) => s + r.prob, 0) / realResults.length
        : 0.5;
    const maxAI = aiResults.length > 0
        ? Math.max(...aiResults.map(r => r.prob))
        : 0.1;

    // ---- 应用规则 ----
    let aiProbability;
    let ruleApplied;

    if (rule1) {
        // 规则1触发：保护真实照片，AI概率必须低
        ruleApplied = 'real-protection';
        aiProbability = Math.min(avgAI, 0.40);
        if (avgReal >= 0.7) aiProbability = Math.min(aiProbability, 0.25);
        if (avgReal >= 0.85) aiProbability = Math.min(aiProbability, 0.15);
    } else if (rule2) {
        // 规则2触发：AI双保险满足，可以判高
        ruleApplied = 'ai-double-confirm';
        aiProbability = Math.max(avgAI, 0.65, maxAI * 0.85);
    } else {
        // 规则3：中间区间（40%~65%），根据特征平衡
        ruleApplied = 'middle-range';
        const aiCount = aiResults.length;
        const realCount = realResults.length;
        const total = aiCount + realCount + 0.01;
        aiProbability = 0.40 + (aiCount / total) * 0.25;
        // 根据强度微调
        if (avgAI > avgReal) aiProbability += 0.05;
        else aiProbability -= 0.05;
    }

    // 最终约束
    aiProbability = Math.max(0.05, Math.min(0.97, aiProbability));
    aiProbability = Math.round(aiProbability * 100) / 100;
    const realProbability = Math.round((1 - aiProbability) * 100) / 100;

    // Verdict
    let verdict;
    if (aiProbability >= 0.65) verdict = 'ai';
    else if (aiProbability <= 0.35) verdict = 'real';
    else verdict = 'uncertain';

    // Summary reasons
    let reasons;
    if (verdict === 'ai') {
        reasons = aiResults.sort((a, b) => b.prob - a.prob).slice(0, 3).map(r => r.reason);
        if (rule2) reasons.unshift('【规则2：AI双保险触发】');
    } else if (verdict === 'real') {
        reasons = realResults.sort((a, b) => b.prob - a.prob).slice(0, 3).map(r => r.reason);
        if (rule1) reasons.unshift('【规则1：真实照片保护】');
    } else {
        reasons = [];
        const topAI = aiResults.sort((a, b) => b.prob - a.prob)[0];
        const topReal = realResults.sort((a, b) => b.prob - a.prob)[0];
        if (topAI) reasons.push(topAI.reason);
        if (topReal) reasons.push(topReal.reason);
        reasons.unshift('【规则3：中间区间】');
    }
    if (reasons.length === 0) reasons = ['各项特征均在正常范围内，无法给出明确判断'];

    return {
        aiProbability,
        realProbability,
        verdict,
        reasons,
        features: results.map(r => ({
            name: r.name,
            prob: r.prob,
            direction: r.direction,
            strength: r.strength,
            reason: r.reason,
        })),
        ruleApplied,
        rule1,
        rule2,
    };
}

// ========================================================================
// FEATURE DETECTORS
// Each returns { prob: 0-1, weight: 0-0.40, direction: 'ai'|'real', strength: 'strong'|'medium'|'weak', reason: string }
// ========================================================================

// --- 1. Checkerboard Artifact ---
// Diffusion-model upscaling: periodic grid-like patterns.
// Weight: 0.35 — reliable when detected, but rare in real photos.
function detectCheckerboard(data, w, h) {
    const checks = [4, 8, 16, 32];

    let totalPeriodicEvidence = 0;
    let maxPeriodicRatio = 0;

    for (const period of checks) {
        let matchX = 0, matchY = 0, countX = 0, countY = 0;
        const step = 3;

        for (let y = period; y < h - period; y += step) {
            for (let x = period; x < w - period; x += step) {
                const i = (y * w + x) * 4;
                const gray = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;

                const grayL = data[i - period * 4] * 0.299 + data[i - period * 4 + 1] * 0.587 + data[i - period * 4 + 2] * 0.114;
                const grayR = data[i + period * 4] * 0.299 + data[i + period * 4 + 1] * 0.587 + data[i + period * 4 + 2] * 0.114;
                if (Math.abs(gray - grayL) < 3 && Math.abs(gray - grayR) < 3 && Math.abs(grayL - grayR) < 5) {
                    matchX++;
                }
                countX++;

                const grayU = data[i - period * w * 4] * 0.299 + data[i - period * w * 4 + 1] * 0.587 + data[i - period * w * 4 + 2] * 0.114;
                const grayD = data[i + period * w * 4] * 0.299 + data[i + period * w * 4 + 1] * 0.587 + data[i + period * w * 4 + 2] * 0.114;
                if (Math.abs(gray - grayU) < 3 && Math.abs(gray - grayD) < 3 && Math.abs(grayU - grayD) < 5) {
                    matchY++;
                }
                countY++;
            }
        }

        const ratioX = countX > 0 ? matchX / countX : 0;
        const ratioY = countY > 0 ? matchY / countY : 0;
        const combinedRatio = ratioX * ratioY;
        if (combinedRatio > maxPeriodicRatio) maxPeriodicRatio = combinedRatio;
        totalPeriodicEvidence += combinedRatio;
    }

    let gradPeriodic = 0, gradCount = 0;
    for (let y = 2; y < h - 2; y += 4) {
        for (let x = 2; x < w - 2; x += 4) {
            const i = (y * w + x) * 4;
            const gx = Math.abs(data[i] - data[i + 4]);
            const gy = Math.abs(data[i] - data[(y + 1) * w + x]);

            if (x + 8 < w) {
                const i2 = (y * w + (x + 8)) * 4;
                const gx2 = Math.abs(data[i2] - data[i2 + 4]);
                if (Math.abs(gx - gx2) < 2 && gx > 3) gradPeriodic++;
            }
            gradCount++;
        }
    }

    const gradPeriodicRatio = gradCount > 0 ? gradPeriodic / gradCount : 0;

    let prob = 0.15;
    if (maxPeriodicRatio > 0.06) prob += 0.25;
    if (maxPeriodicRatio > 0.10) prob += 0.20;
    if (totalPeriodicEvidence > 0.10) prob += 0.10;
    if (gradPeriodicRatio > 0.30) prob += 0.20;

    prob = Math.min(0.92, prob);

    if (prob >= 0.70) {
        return { prob, weight: 0.35, direction: 'ai', strength: 'strong', reason: '检测到棋盘格/摩尔纹伪影（扩散模型放大典型痕迹）' };
    } else if (prob >= 0.40) {
        return { prob, weight: 0.25, direction: 'ai', strength: 'medium', reason: '像素存在轻微周期性重复模式' };
    }
    return { prob: 0.18, weight: 0.15, direction: 'real', strength: 'weak', reason: '未检测到周期性伪影' };
}

// --- 2. Noise Analysis (BIDIRECTIONAL) ---
// Real cameras produce spatially varying sensor noise.
// AI images: unnaturally smooth or perfectly uniform noise.
// Weight: 0.30 — important but can be fooled by post-processing.
function detectNoiseAnomaly(data, w, h) {
    const patchCount = 30;
    const patchSize = 10;
    const variances = [];
    const rng = mulberry32(42);

    for (let p = 0; p < patchCount; p++) {
        const sx = Math.floor(rng() * (w - patchSize));
        const sy = Math.floor(rng() * (h - patchSize));
        let sum = 0, sumSq = 0, count = 0;
        for (let py = 0; py < patchSize; py++) {
            for (let px = 1; px < patchSize; px++) {
                const i = ((sy + py) * w + (sx + px)) * 4;
                const ip = ((sy + py) * w + (sx + px - 1)) * 4;
                const d = Math.abs(
                    (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) -
                    (data[ip] * 0.299 + data[ip + 1] * 0.587 + data[ip + 2] * 0.114)
                );
                sum += d; sumSq += d * d; count++;
            }
        }
        const mean = sum / count;
        variances.push(Math.max(0, sumSq / count - mean * mean));
    }

    const avgVar = variances.reduce((a, b) => a + b, 0) / variances.length;
    const varOfVars = variances.reduce((s, v) => s + (v - avgVar) ** 2, 0) / variances.length;
    const cv = Math.sqrt(varOfVars) / Math.max(0.1, avgVar);

    // AI hallmarks: very low noise AND uniform across patches
    if (avgVar < 25 && varOfVars < 60) {
        return { prob: 0.85, weight: 0.30, direction: 'ai', strength: 'strong', reason: '噪声几乎为零且完全均匀（方差 ' + avgVar.toFixed(1) + '），AI 图像强烈特征' };
    } else if (cv < 0.18 && avgVar > 5) {
        return { prob: 0.78, weight: 0.28, direction: 'ai', strength: 'strong', reason: '噪声空间分布异常均匀（变异系数 ' + cv.toFixed(2) + '），真实照片通常 > 0.30' };
    } else if (avgVar < 40 && cv < 0.25) {
        return { prob: 0.62, weight: 0.25, direction: 'ai', strength: 'medium', reason: '噪声水平偏低且空间变化不足（CV ' + cv.toFixed(2) + '）' };
    } else if (cv < 0.30) {
        return { prob: 0.50, weight: 0.20, direction: 'ai', strength: 'medium', reason: '噪声空间均匀度略高于自然范围' };
    } else if (cv > 0.70 && avgVar > 80) {
        return { prob: 0.82, weight: 0.30, direction: 'real', strength: 'strong', reason: '噪声空间变化丰富且水平自然（CV ' + cv.toFixed(2) + '），符合真实相机特征' };
    } else if (cv > 0.45) {
        return { prob: 0.65, weight: 0.25, direction: 'real', strength: 'medium', reason: '噪声空间变化自然（CV ' + cv.toFixed(2) + '），倾向于真实照片' };
    }
    return { prob: 0.45, weight: 0.15, direction: 'real', strength: 'weak', reason: '噪声分布无明显异常，略偏向真实照片' };
}

// --- 3. Frequency Distribution (BIDIRECTIONAL) ---
// Laplacian analysis: AI textures show atypical high/low frequency energy.
// Weight: 0.28 — moderate reliability.
function detectFrequencyAnomaly(data, w, h) {
    let hfEnergy = 0, lfEnergy = 0, count = 0;
    const patchHF = [];
    const patchSize = 64;

    for (let y = 2; y < h - 2; y += 3) {
        for (let x = 2; x < w - 2; x += 3) {
            const i = (y * w + x) * 4;
            const g = (c) => data[c] * 0.299 + data[c + 1] * 0.587 + data[c + 2] * 0.114;
            const lap = Math.abs(g(i) * 4 - g(i - 4) - g(i + 4) - g(i - w * 4) - g(i + w * 4));
            hfEnergy += lap;
            lfEnergy += g(i);
            count++;

            const pxIdx = Math.floor(y / patchSize) * Math.floor(w / patchSize) + Math.floor(x / patchSize);
            if (!patchHF[pxIdx]) patchHF[pxIdx] = { sum: 0, count: 0 };
            patchHF[pxIdx].sum += lap;
            patchHF[pxIdx].count++;
        }
    }

    const avgHF = hfEnergy / count;
    const avgLF = lfEnergy / count;
    const hfRatio = avgHF / Math.max(1, avgLF);

    const patchMeans = patchHF.filter(p => p.count > 10).map(p => p.sum / p.count);
    const patchMeanAvg = patchMeans.reduce((a, b) => a + b, 0) / patchMeans.length;
    const patchMeanStd = Math.sqrt(patchMeans.reduce((s, m) => s + (m - patchMeanAvg) ** 2, 0) / patchMeans.length);
    const patchCV = patchMeanStd / Math.max(1, patchMeanAvg);

    if (hfRatio < 0.012) {
        return { prob: 0.83, weight: 0.28, direction: 'ai', strength: 'strong', reason: '高频能量极低（' + hfRatio.toFixed(4) + '），画面被过度平滑' };
    } else if (hfRatio < 0.025 && patchCV < 0.35) {
        return { prob: 0.70, weight: 0.28, direction: 'ai', strength: 'strong', reason: '高频能量偏低且空间分布过于均匀（AI 图像典型特征）' };
    } else if (hfRatio < 0.035) {
        return { prob: 0.55, weight: 0.22, direction: 'ai', strength: 'medium', reason: '高频纹理能量偏低（' + hfRatio.toFixed(4) + '）' };
    } else if (patchCV < 0.20 && avgHF > 5) {
        return { prob: 0.62, weight: 0.25, direction: 'ai', strength: 'medium', reason: '高频能量空间分布异常均匀，可能是 AI 生成的高清纹理' };
    } else if (patchCV > 0.65) {
        return { prob: 0.78, weight: 0.28, direction: 'real', strength: 'strong', reason: '高频纹理空间变化丰富（CV ' + patchCV.toFixed(2) + '），符合自然照片' };
    } else if (patchCV > 0.50) {
        return { prob: 0.60, weight: 0.22, direction: 'real', strength: 'medium', reason: '高频纹理空间变化较丰富，倾向于真实照片' };
    }
    return { prob: 0.45, weight: 0.15, direction: 'real', strength: 'weak', reason: '高频纹理分布无明显异常' };
}

// --- 4. Texture Repetition ---
// AI images often have repeating texture patterns (hair, skin, fabric, backgrounds).
// Weight: 0.25 — moderate reliability, some real textures (brick, tile) are naturally repetitive.
function detectTextureRepetition(data, w, h) {
    const blockSize = 24;
    const blocksX = Math.floor(w / blockSize);
    const blocksY = Math.floor(h / blockSize);
    const blockSigs = [];

    for (let by = 0; by < blocksY; by++) {
        for (let bx = 0; bx < blocksX; bx++) {
            const ox = bx * blockSize, oy = by * blockSize;
            let energy = 0, count = 0;
            const dirHist = new Array(8).fill(0);
            let meanR = 0, meanG = 0, meanB = 0;

            for (let y = oy; y < oy + blockSize; y += 2) {
                for (let x = ox; x < ox + blockSize; x += 2) {
                    const i = (y * w + x) * 4;
                    meanR += data[i]; meanG += data[i + 1]; meanB += data[i + 2];
                    const dx = Math.abs(data[i] - data[i + 4]);
                    const dy = Math.abs(data[i] - data[(y + 1) * w + x]);
                    energy += dx + dy;
                    if (dx + dy > 4) {
                        const a = Math.atan2(dy, dx);
                        dirHist[Math.floor(((a + Math.PI) / (2 * Math.PI)) * 8) % 8]++;
                    }
                    count++;
                }
            }
            const n = Math.max(1, count);
            blockSigs.push({
                energy: energy / n,
                meanR: meanR / n, meanG: meanG / n, meanB: meanB / n,
                dirHist,
                entropy: dirHist.reduce((e, d) => { if (d > 0) { const p = d / n; return e - p * Math.log2(p); } return e; }, 0),
            });
        }
    }

    if (blockSigs.length < 9) return { prob: 0.35, weight: 0.10, direction: 'real', strength: 'weak', reason: '纹理数据不足' };

    // Find similar block pairs
    let closeMatches = 0, totalPairs = 0;
    const sampleSize = Math.min(50, blockSigs.length);
    const rng = mulberry32(999);

    for (let s = 0; s < sampleSize; s++) {
        const iA = Math.floor(rng() * blockSigs.length);
        for (let t = 0; t < 5; t++) {
            const iB = Math.floor(rng() * blockSigs.length);
            if (iA === iB) continue;
            const a = blockSigs[iA], b = blockSigs[iB];
            const dE = Math.abs(a.energy - b.energy) / Math.max(1, (a.energy + b.energy) / 2);
            const dR = Math.abs(a.meanR - b.meanR) / 255;
            const dG = Math.abs(a.meanG - b.meanG) / 255;
            const dB = Math.abs(a.meanB - b.meanB) / 255;
            const dH = Math.abs(a.entropy - b.entropy) / 3;
            const dist = (dE + dR + dG + dB + dH) / 5;
            if (dist < 0.08) closeMatches++;
            totalPairs++;
        }
    }

    const matchRate = totalPairs > 0 ? closeMatches / totalPairs : 0;

    // Energy CV
    const energies = blockSigs.map(b => b.energy);
    const avgE = energies.reduce((a, b) => a + b, 0) / energies.length;
    const stdE = Math.sqrt(energies.reduce((s, e) => s + (e - avgE) ** 2, 0) / energies.length);
    const energyCV = stdE / Math.max(1, avgE);

    // Direction entropy
    const avgEntropy = blockSigs.reduce((s, b) => s + b.entropy, 0) / blockSigs.length;
    const lowEntropyRatio = blockSigs.filter(b => b.entropy < 1.2).length / blockSigs.length;

    // Scoring
    let prob = 0.1;
    if (matchRate > 0.25) prob += 0.45; // lots of similar blocks
    else if (matchRate > 0.15) prob += 0.25;
    if (energyCV < 0.15) prob += 0.20; // texture energy too uniform
    else if (energyCV < 0.25) prob += 0.10;
    if (lowEntropyRatio > 0.4) prob += 0.15; // many blocks with single-direction texture

    prob = Math.min(0.90, prob);

    if (prob >= 0.65) {
        return { prob, weight: 0.25, direction: 'ai', strength: 'strong', reason: '纹理存在大量重复/规则化模式（相似块比率 ' + (matchRate * 100).toFixed(0) + '%，能量CV ' + energyCV.toFixed(2) + '）' };
    } else if (prob >= 0.45) {
        return { prob, weight: 0.20, direction: 'ai', strength: 'medium', reason: '纹理均匀度偏高，存在轻微重复趋势' };
    }
    return { prob: 0.22, weight: 0.18, direction: 'real', strength: 'weak', reason: '纹理分布自然，空间变化合理' };
}

// --- 5. Detail Repetition ---
// Patch-level matching: detect copied hair, skin pores, background elements.
// Weight: 0.30 — reliable AI signal when found, but single-feature max contribution capped.
function detectDetailRepetition(data, w, h) {
    const patchSize = 14;
    const searchRadius = 56;
    const numSamples = 70;
    const rng = mulberry32(777);
    let closeMatch = 0, veryCloseMatch = 0;

    for (let s = 0; s < numSamples; s++) {
        const sx = Math.floor(rng() * (w - patchSize * 2 - searchRadius)) + searchRadius;
        const sy = Math.floor(rng() * (h - patchSize * 2 - searchRadius)) + searchRadius;
        const srcSig = getPatchSig(data, w, sx, sy, patchSize);

        let bestDist = Infinity;
        for (let j = 0; j < 5; j++) {
            const dx = Math.floor((rng() - 0.5) * searchRadius * 2);
            const dy = Math.floor((rng() - 0.5) * searchRadius * 2);
            const tx = sx + dx, ty = sy + dy;
            if (tx < 0 || tx + patchSize > w || ty < 0 || ty + patchSize > h) continue;
            if (Math.abs(dx) < patchSize && Math.abs(dy) < patchSize) continue;
            const tgtSig = getPatchSig(data, w, tx, ty, patchSize);
            const dist = sigDist(srcSig, tgtSig);
            if (dist < bestDist) bestDist = dist;
        }

        if (bestDist < 0.12) closeMatch++;
        if (bestDist < 0.06) veryCloseMatch++;
    }

    const closeRate = closeMatch / numSamples;
    const veryCloseRate = veryCloseMatch / numSamples;

    if (veryCloseRate > 0.15) {
        return { prob: 0.82, weight: 0.30, direction: 'ai', strength: 'strong', reason: '检测到大量高度相似的局部细节（毛发/纹理复制痕迹，高度相似率 ' + (veryCloseRate * 100).toFixed(0) + '%）' };
    } else if (closeRate > 0.25) {
        return { prob: 0.70, weight: 0.28, direction: 'ai', strength: 'strong', reason: '局部细节存在明显重复模式（相似率 ' + (closeRate * 100).toFixed(0) + '%）' };
    } else if (closeRate > 0.15) {
        return { prob: 0.52, weight: 0.20, direction: 'ai', strength: 'medium', reason: '局部细节有轻微重复趋势' };
    }
    return { prob: 0.18, weight: 0.15, direction: 'real', strength: 'weak', reason: '局部细节丰富多样，无重复痕迹' };
}

function getPatchSig(data, w, x, y, size) {
    let rS = 0, gS = 0, bS = 0, rSq = 0, gSq = 0, bSq = 0, gH = 0, gV = 0, n = 0;
    for (let py = 0; py < size; py += 2) {
        for (let px = 0; px < size; px += 2) {
            const i = ((y + py) * w + (x + px)) * 4;
            const r = data[i], g = data[i + 1], b = data[i + 2];
            rS += r; gS += g; bS += b;
            rSq += r * r; gSq += g * g; bSq += b * b;
            if (px + 2 < size) { const ni = ((y + py) * w + (x + px + 2)) * 4; gH += Math.abs(r - data[ni]) + Math.abs(g - data[ni + 1]) + Math.abs(b - data[ni + 2]); }
            if (py + 2 < size) { const ni = ((y + py + 2) * w + (x + px)) * 4; gV += Math.abs(r - data[ni]) + Math.abs(g - data[ni + 1]) + Math.abs(b - data[ni + 2]); }
            n++;
        }
    }
    n = Math.max(1, n);
    return { rM: rS / n, gM: gS / n, bM: bS / n, rStd: Math.sqrt(Math.max(0, rSq / n - (rS / n) ** 2)), gStd: Math.sqrt(Math.max(0, gSq / n - (gS / n) ** 2)), bStd: Math.sqrt(Math.max(0, bSq / n - (bS / n) ** 2)), gH: gH / n, gV: gV / n };
}

function sigDist(a, b) {
    const d = [(a.rM - b.rM) / 255, (a.gM - b.gM) / 255, (a.bM - b.bM) / 255, (a.rStd - b.rStd) / 128, (a.gStd - b.gStd) / 128, (a.bStd - b.bStd) / 128, (a.gH - b.gH) / 100, (a.gV - b.gV) / 100];
    return Math.sqrt(d.reduce((s, v) => s + v * v, 0)) / Math.sqrt(d.length);
}

// --- 6. Edge Analysis (BIDIRECTIONAL) ---
// AI images: edges too smooth, too consistent. Real photos: varied edge quality.
// Weight: 0.22 — moderate reliability.
function detectEdgeArtifact(data, w, h) {
    const mags = [];
    const dirs = [];
    let totalEdge = 0, edgeCount = 0;
    const gridCols = 16, gridRows = 16;
    const edgeGrid = new Array(gridCols * gridRows).fill(0);
    const gcW = Math.floor(w / gridCols), gcH = Math.floor(h / gridRows);

    for (let y = 1; y < h - 1; y += 2) {
        for (let x = 1; x < w - 1; x += 2) {
            const i = (y * w + x) * 4;
            const g = (c) => data[c] * 0.299 + data[c + 1] * 0.587 + data[c + 2] * 0.114;
            const gx = -g(i - 4 - w * 4) + g(i + 4 - w * 4) - 2 * g(i - 4) + 2 * g(i + 4) - g(i - 4 + w * 4) + g(i + 4 + w * 4);
            const gy = -g(i - 4 - w * 4) - 2 * g(i - w * 4) - g(i + 4 - w * 4) + g(i - 4 + w * 4) + 2 * g(i + w * 4) + g(i + 4 + w * 4);
            const mag = Math.sqrt(gx * gx + gy * gy);
            if (mag > 12) {
                mags.push(mag);
                dirs.push(Math.atan2(gy, gx));
                totalEdge += mag;
                edgeCount++;
                const gc = Math.min(gridCols - 1, Math.floor(x / gcW));
                const gr = Math.min(gridRows - 1, Math.floor(y / gcH));
                edgeGrid[gr * gridCols + gc] += mag;
            }
        }
    }

    if (edgeCount < 20) return { prob: 0.35, weight: 0.10, direction: 'real', strength: 'weak', reason: '边缘数据不足' };

    const avgMag = totalEdge / edgeCount;
    const magVar = mags.reduce((s, m) => s + (m - avgMag) ** 2, 0) / edgeCount;
    const magCV = Math.sqrt(magVar) / Math.max(1, avgMag);

    // Grid spatial distribution
    const gridSums = edgeGrid.filter(v => v > 0);
    const gridAvg = gridSums.reduce((a, b) => a + b, 0) / gridSums.length;
    const gridVar = gridSums.reduce((s, v) => s + (v - gridAvg) ** 2, 0) / gridSums.length;
    const gridCV = Math.sqrt(gridVar) / Math.max(1, gridAvg);

    // Direction concentration
    const dirBins = new Array(8).fill(0);
    for (const d of dirs) dirBins[Math.floor(((d + Math.PI) / (2 * Math.PI)) * 8) % 8]++;
    const dirMax = Math.max(...dirBins);
    const dirConcentration = dirMax / edgeCount;

    let prob = 0.1;
    if (magCV < 0.25) { prob += 0.30; } // edges too consistent
    else if (magCV < 0.38) { prob += 0.12; }
    if (gridCV < 0.35) { prob += 0.20; } // spatially too uniform
    if (dirConcentration > 0.28) { prob += 0.15; } // direction too concentrated

    prob = Math.min(0.88, prob);

    if (prob >= 0.60) {
        return { prob, weight: 0.22, direction: 'ai', strength: 'strong', reason: '边缘特征异常：强度一致性过高（CV ' + magCV.toFixed(2) + '），空间分布过于均匀' };
    } else if (prob >= 0.38) {
        return { prob, weight: 0.18, direction: 'ai', strength: 'medium', reason: '边缘特征存在轻微不自然' };
    }
    return { prob: 0.20, weight: 0.15, direction: 'real', strength: 'weak', reason: '边缘分布自然' };
}

// --- 7. Posterization (WEAK, AI direction) ---
// AI upscaling leaves color banding artifacts.
// Weight: 0.18 — can also appear in low-bit-depth real photos.
function detectPosterization(data) {
    const buckets = [new Array(256).fill(0), new Array(256).fill(0), new Array(256).fill(0)];
    for (let i = 0; i < data.length; i += 16) {
        buckets[0][data[i]]++;
        buckets[1][data[i + 1]]++;
        buckets[2][data[i + 2]]++;
    }

    let totalGaps = 0;
    for (const b of buckets) {
        for (let v = 1; v < 255; v++) {
            if (b[v - 1] > 10 && b[v] === 0 && b[v + 1] > 10) totalGaps++;
        }
    }

    let usedCounts = buckets.map(b => b.filter(v => v > 0).length);
    const avgUsed = usedCounts.reduce((a, b) => a + b, 0) / 3;

    let prob = 0.1;
    if (totalGaps > 25) prob += 0.40;
    else if (totalGaps > 15) prob += 0.25;
    else if (totalGaps > 8) prob += 0.12;
    if (avgUsed < 130) prob += 0.20;
    else if (avgUsed < 180) prob += 0.08;

    prob = Math.min(0.85, prob);

    if (prob >= 0.55) {
        return { prob, weight: 0.18, direction: 'ai', strength: 'medium', reason: '色值分布存在明显色带/量化痕迹（断层 ' + totalGaps + ' 处）' };
    } else if (prob >= 0.30) {
        return { prob, weight: 0.12, direction: 'ai', strength: 'weak', reason: '存在轻微色带痕迹' };
    }
    return { prob: 0.18, weight: 0.10, direction: 'real', strength: 'weak', reason: '色值分布连续' };
}

// --- 8. Compression Artifact (BIDIRECTIONAL) ---
// JPEG block patterns. Re-compressed AI images show unusual patterns.
// Weight: 0.20 — common in both AI and real images after JPEG save.
function detectCompression(data, w, h) {
    let boundaryDiff = 0, interiorDiff = 0, bCount = 0, iCount = 0;
    for (let y = 1; y < h - 1; y += 2) {
        for (let x = 1; x < w - 1; x += 2) {
            const i = (y * w + x) * 4;
            const ip = (y * w + (x - 1)) * 4;
            const diff = Math.abs(data[i] - data[ip]) + Math.abs(data[i + 1] - data[ip + 1]) + Math.abs(data[i + 2] - data[ip + 2]);
            if (x % 8 === 0) { boundaryDiff += diff; bCount++; }
            else { interiorDiff += diff; iCount++; }
        }
    }
    if (bCount === 0 || iCount === 0) return { prob: 0.30, weight: 0.10, direction: 'real', strength: 'weak', reason: '压缩特征不显著' };
    const ratio = (boundaryDiff / bCount) / Math.max(1, interiorDiff / iCount);

    if (ratio > 2.2) {
        return { prob: 0.70, weight: 0.20, direction: 'ai', strength: 'strong', reason: 'JPEG 8x8 块边界跳变显著（比值 ' + ratio.toFixed(1) + '），疑似二次压缩' };
    } else if (ratio > 1.6) {
        return { prob: 0.52, weight: 0.15, direction: 'ai', strength: 'medium', reason: 'JPEG 块边界有轻微异常' };
    } else if (ratio < 1.0) {
        return { prob: 0.60, weight: 0.15, direction: 'real', strength: 'medium', reason: 'JPEG 块边界无跳变，压缩模式自然' };
    }
    return { prob: 0.20, weight: 0.12, direction: 'real', strength: 'weak', reason: '压缩伪影分布正常' };
}

// --- 9. Color Distribution (WEAK, AI direction) ---
// Diffusion models produce characteristic color clustering.
// Weight: 0.15 — weak signal, many real photos also have limited palettes.
function detectColorAnomaly(data) {
    let grayCount = 0, total = 0;
    const satHist = new Array(21).fill(0);
    const hueHist = new Array(12).fill(0);

    for (let i = 0; i < data.length; i += 16) {
        const r = data[i], g = data[i + 1], b = data[i + 2];
        if (Math.abs(r - g) < 4 && Math.abs(r - b) < 4 && Math.abs(g - b) < 4) grayCount++;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const sat = max === 0 ? 0 : (max - min) / max;
        satHist[Math.min(20, Math.floor(sat * 20))]++;
        if (max - min > 10) {
            let hue = 0;
            if (max === r) hue = ((g - b) / (max - min) + 6) % 6;
            else if (max === g) hue = (b - r) / (max - min) + 2;
            else hue = (r - g) / (max - min) + 4;
            hueHist[Math.min(11, Math.floor(hue * 2))]++;
        }
        total++;
    }

    const grayRatio = grayCount / total;
    const midSatRatio = (satHist[5] + satHist[6] + satHist[7] + satHist[8] + satHist[9]) / total;
    const hueAvg = hueHist.reduce((a, b) => a + b, 0) / 12;
    const hueVar = hueHist.reduce((s, v) => s + (v - hueAvg) ** 2, 0) / 12;
    const hueCV = Math.sqrt(hueVar) / Math.max(1, hueAvg);

    let prob = 0.15;
    if (grayRatio > 0.35) prob += 0.20;
    if (midSatRatio > 0.45) prob += 0.15;
    if (hueCV < 0.3 && hueAvg > 100) prob += 0.12;

    if (prob >= 0.52) {
        return { prob: Math.min(0.72, prob), weight: 0.15, direction: 'ai', strength: 'medium', reason: '颜色分布呈现扩散模型特征（饱和度集中，色调过于均匀）' };
    }
    return { prob, weight: 0.10, direction: 'real', strength: 'weak', reason: '颜色分布自然' };
}

// --- 10. Symmetry Analysis (WEAK, AI direction) ---
// AI images sometimes have unnaturally perfect symmetry.
// Weight: 0.12 — architecture/portrait photos can be naturally symmetric.
function detectSymmetryAnomaly(data, w, h) {
    const halfW = Math.floor(w / 2);
    const halfH = Math.floor(h / 2);
    const step = 4;
    let vSym = 0, vTotal = 0, hSym = 0, hTotal = 0;

    for (let y = 0; y < h; y += step) {
        for (let x = 0; x < halfW; x += step) {
            const iL = (y * w + x) * 4;
            const iR = (y * w + (w - 1 - x)) * 4;
            const diff = Math.abs(data[iL] - data[iR]) + Math.abs(data[iL + 1] - data[iR + 1]) + Math.abs(data[iL + 2] - data[iR + 2]);
            vTotal++;
            if (diff < 12) vSym++;
        }
    }
    for (let y = 0; y < halfH; y += step) {
        for (let x = 0; x < w; x += step) {
            const iT = (y * w + x) * 4;
            const iB = ((h - 1 - y) * w + x) * 4;
            const diff = Math.abs(data[iT] - data[iB]) + Math.abs(data[iT + 1] - data[iB + 1]) + Math.abs(data[iT + 2] - data[iB + 2]);
            hTotal++;
            if (diff < 12) hSym++;
        }
    }

    const vRatio = vTotal > 0 ? vSym / vTotal : 0;
    const hRatio = hTotal > 0 ? hSym / hTotal : 0;
    const maxSym = Math.max(vRatio, hRatio);
    const avgSym = (vRatio + hRatio) / 2;

    if (avgSym > 0.82) {
        return { prob: 0.55, weight: 0.12, direction: 'ai', strength: 'medium', reason: '图像对称性异常完美（双向平均 ' + (avgSym * 100).toFixed(0) + '%）' };
    } else if (maxSym > 0.88) {
        return { prob: 0.45, weight: 0.10, direction: 'ai', strength: 'weak', reason: '单方向对称性过高（' + (maxSym * 100).toFixed(0) + '%）' };
    }
    return { prob: 0.18, weight: 0.08, direction: 'real', strength: 'weak', reason: '对称性正常' };
}

// --- 11. File Signature (WEAK but high-confidence when matched) ---
// Filename tells a lot. Not a real image feature, but useful as tiebreaker.
// Weight: 0.25 when matched (file name is metadata, not pixel analysis).
function detectFileSignature(file) {
    const name = file.name.toLowerCase();
    const aiWords = ['midjourney', 'dall', 'stable', 'diffusion', 'generated', 'ai_', 'gen_', 'sd_', 'copilot', 'firefly', 'flux', 'kling', 'sora', 'runway', 'ideogram', 'imagen', 'comfyui', 'civitai'];
    if (aiWords.some(k => name.includes(k))) {
        return { prob: 0.90, weight: 0.25, direction: 'ai', strength: 'strong', reason: '文件名包含 AI 工具关键词' };
    }
    if (file.type === 'image/png' && file.size > 4 * 1024 * 1024) {
        return { prob: 0.55, weight: 0.15, direction: 'ai', strength: 'medium', reason: '大尺寸 PNG 文件（AI 生成图片常见格式）' };
    }
    return { prob: 0.15, weight: 0.10, direction: 'real', strength: 'weak', reason: '文件特征正常' };
}

// Deterministic PRNG
function mulberry32(a) {
    return function () {
        a |= 0; a = a + 0x6D2B79F5 | 0;
        let t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}

// ========================================================================
// UI RENDERING
// ========================================================================

function showResult(file, analysis) {
    const aiPct = Math.round(analysis.aiProbability * 100);
    const realPct = 100 - aiPct;
    const verdict = analysis.verdict;

    resultImg.src = URL.createObjectURL(file);

    if (verdict === 'ai') {
        resultBadge.className = 'result-badge ai';
        resultBadge.textContent = '🤖 大概率 AI 生成';
    } else if (verdict === 'real') {
        resultBadge.className = 'result-badge human';
        resultBadge.textContent = '📷 大概率真实照片';
    } else {
        resultBadge.className = 'result-badge uncertain';
        resultBadge.textContent = '❓ 无法确定';
    }

    confidenceFill.style.width = aiPct + '%';
    confidenceFill.className = 'confidence-fill ' + (aiPct >= 65 ? 'ai' : aiPct <= 35 ? 'human' : 'uncertain');

    resultDetail.textContent = analysis.reasons.join('；');

    // Tech detail panel
    let techHtml = '<div class="tech-summary">';
    techHtml += '<div class="tech-prob-row">';
    techHtml += '<span class="tech-prob-ai">AI 生成概率 <strong>' + aiPct + '%</strong></span>';
    techHtml += '<span class="tech-prob-real">真实照片概率 <strong>' + realPct + '%</strong></span>';
    techHtml += '</div>';
    // Show which rule applied
    if (analysis.ruleApplied === 'real-protection') {
        techHtml += '<div class="tech-real-signal">规则1触发：真实照片保护（AI概率锁定 ≤40%）</div>';
    } else if (analysis.ruleApplied === 'ai-double-confirm') {
        techHtml += '<div class="tech-strong-signal">规则2触发：AI双保险验证通过（棋盘格 + 纹理/细节重复）</div>';
    } else {
        techHtml += '<div class="tech-rule-middle">规则3：特征交叉验证中，无法给出明确判定</div>';
    }
    techHtml += '</div>';

    techHtml += '<div class="tech-features">';
    const sorted = [...analysis.features].sort((a, b) => Math.abs(b.prob - 0.5) - Math.abs(a.prob - 0.5));
    for (const f of sorted) {
        const pct = Math.round(f.prob * 100);
        let cls, icon;
        if (f.direction === 'ai' && pct >= 60) { cls = 'ai'; icon = '🔴'; }
        else if (f.direction === 'real' && pct >= 60) { cls = 'human'; icon = '🟢'; }
        else if (f.direction === 'ai' && pct >= 40) { cls = 'uncertain'; icon = '🟠'; }
        else if (f.direction === 'real' && pct >= 40) { cls = 'uncertain'; icon = '🟡'; }
        else { cls = 'uncertain'; icon = '⚪'; }
        const dirLabel = f.direction === 'ai' ? '<span class="dir-tag ai-dir">AI</span>' : '<span class="dir-tag real-dir">真实</span>';
        techHtml += '<div class="tech-feature-item">';
        techHtml += '<div class="tech-feature-header">';
        techHtml += '<span class="tech-feature-name">' + icon + ' ' + f.name + ' ' + dirLabel + '</span>';
        techHtml += '<span class="tech-feature-pct ' + cls + '">' + pct + '%</span>';
        techHtml += '</div>';
        techHtml += '<div class="tech-feature-bar"><div class="tech-feature-fill ' + cls + '" style="width:' + pct + '%"></div></div>';
        techHtml += '<div class="tech-feature-reason">' + f.reason + '</div>';
        techHtml += '</div>';
    }
    techHtml += '</div>';
    techHtml += '<div class="tech-disclaimer">分析基于 ' + analysis.features.length + ' 项本地特征检测，采用三条硬规则判定。仅供参考。</div>';

    techDetailText.innerHTML = techHtml;
    result.classList.remove('hidden');
}

// ---- LocalStorage History ----
function getHistory() {
    try { return JSON.parse(localStorage.getItem('ai-detector-history') || '[]'); }
    catch { return []; }
}
function saveToHistory(file, analysis) {
    const entry = {
        id: Date.now(),
        name: file.name,
        size: file.size,
        type: file.type,
        aiProbability: analysis.aiProbability,
        verdict: analysis.verdict,
        reasons: analysis.reasons,
        thumb: '',
        time: new Date().toLocaleString('zh-CN')
    };
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
        const c = document.createElement('canvas');
        c.width = 64; c.height = 64;
        c.getContext('2d').drawImage(img, 0, 0, 64, 64);
        entry.thumb = c.toDataURL('image/jpeg', 0.6);
        URL.revokeObjectURL(url);
        const hist = getHistory();
        hist.unshift(entry);
        if (hist.length > 20) hist.length = 20;
        localStorage.setItem('ai-detector-history', JSON.stringify(hist));
        renderHistory();
    };
    img.src = url;
}
function renderHistory() {
    const hist = getHistory();
    if (!hist.length) { historySection.classList.add('hidden'); return; }
    historySection.classList.remove('hidden');
    historyList.innerHTML = hist.map(h => {
        const pct = Math.round((h.aiProbability || h.confidence || 0) * 100);
        const v = h.verdict || (h.result || 'uncertain');
        const label = v === 'ai' ? 'AI' : v === 'real' ? '真实' : '?';
        const badgeClass = v === 'ai' ? 'ai' : v === 'real' ? 'human' : 'uncertain';
        return '<div class="history-item" data-id="' + h.id + '">' +
            '<div class="history-thumb"><img src="' + (h.thumb || '') + '" alt=""></div>' +
            '<div class="history-info"><div class="history-filename">' + escapeHtml(h.name) + '</div><div class="history-time">' + escapeHtml(h.time) + '</div></div>' +
            '<span class="history-badge ' + badgeClass + '">' + label + '</span>' +
            '<span class="history-confidence">' + pct + '%</span></div>';
    }).join('');
}
function clearHistory() {
    localStorage.removeItem('ai-detector-history');
    renderHistory();
}
function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

renderHistory();
