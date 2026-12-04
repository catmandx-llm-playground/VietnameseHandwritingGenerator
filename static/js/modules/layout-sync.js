/**
 * Layout Sync & Diff Engine
 * Pure functions (zero DOM dependencies) for reconciling per-line and per-word
 * customizations across text edits, line deletions, insertions, and undo operations.
 */

/**
 * Computes Longest Common Subsequence index pairs [(oldIdx, newIdx)] between two slices.
 * @template T
 * @param {T[]} oldSlice
 * @param {T[]} newSlice
 * @param {(a: T, b: T) => boolean} isEqual
 * @returns {Array<[number, number]>}
 */
function computeLcsPairs(oldSlice, newSlice, isEqual) {
    const m = oldSlice.length;
    const n = newSlice.length;
    if (m === 0 || n === 0) return [];

    // dp table of dimensions (m + 1) x (n + 1)
    const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
        for (let j = n - 1; j >= 0; j--) {
            if (isEqual(oldSlice[i], newSlice[j])) {
                dp[i][j] = dp[i + 1][j + 1] + 1;
            } else {
                dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
            }
        }
    }

    const pairs = [];
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
        if (isEqual(oldSlice[i], newSlice[j])) {
            pairs.push([i, j]);
            i++;
            j++;
        } else if (dp[i + 1][j] >= dp[i][j + 1]) {
            i++;
        } else {
            j++;
        }
    }
    return pairs;
}

/**
 * Aligns two sequences using prefix/suffix trimming + LCS + local edit pairing.
 * Returns matched pairs `{ oldIdx, newIdx, kind: 'exact' | 'edit' }` plus unmatched indices.
 *
 * @template T
 * @param {T[]} oldItems
 * @param {T[]} newItems
 * @param {{
 *   isEqual?: (a: T, b: T) => boolean,
 *   similarity?: (a: T, b: T) => number
 * }} [options]
 * @returns {{
 *   matches: Array<{ oldIdx: number, newIdx: number, kind: 'exact' | 'edit' }>,
 *   deletedOldIndices: number[],
 *   insertedNewIndices: number[]
 * }}
 */
export function diffSequence(oldItems, newItems, options = {}) {
    const isEqual = options.isEqual || ((a, b) => a === b);
    const similarity = options.similarity || null;

    const oldLen = oldItems.length;
    const newLen = newItems.length;

    let prefix = 0;
    while (prefix < oldLen && prefix < newLen && isEqual(oldItems[prefix], newItems[prefix])) {
        prefix++;
    }

    let suffix = 0;
    while (
        suffix < (oldLen - prefix) &&
        suffix < (newLen - prefix) &&
        isEqual(oldItems[oldLen - 1 - suffix], newItems[newLen - 1 - suffix])
    ) {
        suffix++;
    }

    const matches = [];
    for (let i = 0; i < prefix; i++) {
        matches.push({ oldIdx: i, newIdx: i, kind: 'exact' });
    }

    const midOldStart = prefix;
    const midOldEnd = oldLen - suffix;
    const midNewStart = prefix;
    const midNewEnd = newLen - suffix;

    const midOld = oldItems.slice(midOldStart, midOldEnd);
    const midNew = newItems.slice(midNewStart, midNewEnd);
    const lcs = computeLcsPairs(midOld, midNew, isEqual);

    // Build anchors in original coordinates (including sentinel end anchor)
    const anchors = lcs.map(([oi, ni]) => ({
        oldIdx: midOldStart + oi,
        newIdx: midNewStart + ni
    }));
    anchors.push({ oldIdx: midOldEnd, newIdx: midNewEnd });

    const deletedOldIndices = [];
    const insertedNewIndices = [];

    let curOld = midOldStart;
    let curNew = midNewStart;

    for (const anchor of anchors) {
        const gapOldCount = anchor.oldIdx - curOld;
        const gapNewCount = anchor.newIdx - curNew;

        if (gapOldCount === 1 && gapNewCount === 1) {
            // Single slot edited in place
            matches.push({ oldIdx: curOld, newIdx: curNew, kind: 'edit' });
        } else if (gapOldCount > 0 && gapNewCount > 0) {
            // Pair unmatched items within the gap using similarity (or positional when equal length)
            const usedOld = new Set();
            const usedNew = new Set();
            const candidates = [];

            for (let oi = curOld; oi < anchor.oldIdx; oi++) {
                for (let ni = curNew; ni < anchor.newIdx; ni++) {
                    const score = similarity ? similarity(oldItems[oi], newItems[ni]) : 0;
                    if (score > 0) {
                        candidates.push({
                            oi,
                            ni,
                            score,
                            dist: Math.abs((oi - curOld) - (ni - curNew))
                        });
                    }
                }
            }

            candidates.sort((a, b) => (b.score - a.score) || (a.dist - b.dist) || (a.oi - b.oi) || (a.ni - b.ni));

            // Keep order-preserving pairings so lines/words don't cross over awkwardly
            const pairedList = [];
            for (const cand of candidates) {
                if (usedOld.has(cand.oi) || usedNew.has(cand.ni)) continue;
                const crosses = pairedList.some(p => (p.oi < cand.oi && p.ni > cand.ni) || (p.oi > cand.oi && p.ni < cand.ni));
                if (crosses) continue;
                usedOld.add(cand.oi);
                usedNew.add(cand.ni);
                pairedList.push({ oi: cand.oi, ni: cand.ni });
            }

            // If counts match and nothing had positive similarity, pair remaining 1-to-1 positionally
            if (gapOldCount === gapNewCount) {
                const remOld = [];
                const remNew = [];
                for (let oi = curOld; oi < anchor.oldIdx; oi++) if (!usedOld.has(oi)) remOld.push(oi);
                for (let ni = curNew; ni < anchor.newIdx; ni++) if (!usedNew.has(ni)) remNew.push(ni);
                for (let k = 0; k < remOld.length; k++) {
                    usedOld.add(remOld[k]);
                    usedNew.add(remNew[k]);
                    pairedList.push({ oi: remOld[k], ni: remNew[k] });
                }
            }

            pairedList.sort((a, b) => a.oi - b.oi);
            for (const p of pairedList) {
                matches.push({ oldIdx: p.oi, newIdx: p.ni, kind: 'edit' });
            }
            for (let oi = curOld; oi < anchor.oldIdx; oi++) {
                if (!usedOld.has(oi)) deletedOldIndices.push(oi);
            }
            for (let ni = curNew; ni < anchor.newIdx; ni++) {
                if (!usedNew.has(ni)) insertedNewIndices.push(ni);
            }
        } else {
            for (let oi = curOld; oi < anchor.oldIdx; oi++) {
                deletedOldIndices.push(oi);
            }
            for (let ni = curNew; ni < anchor.newIdx; ni++) {
                insertedNewIndices.push(ni);
            }
        }

        if (anchor.oldIdx < midOldEnd && anchor.newIdx < midNewEnd) {
            matches.push({ oldIdx: anchor.oldIdx, newIdx: anchor.newIdx, kind: 'exact' });
        }
        curOld = anchor.oldIdx + 1;
        curNew = anchor.newIdx + 1;
    }

    for (let s = suffix - 1; s >= 0; s--) {
        matches.push({
            oldIdx: oldLen - 1 - s,
            newIdx: newLen - 1 - s,
            kind: 'exact'
        });
    }

    matches.sort((a, b) => a.newIdx - b.newIdx);

    return { matches, deletedOldIndices, insertedNewIndices };
}

/**
 * Extracts raw word tokens from a line string, matching boardRenderer's whitespace splitting.
 * @param {string} line
 * @returns {string[]}
 */
export function extractRawWords(line) {
    const normalized = String(line || '').replace(/[\t]/g, '    ').trim();
    if (!normalized) return [];
    return normalized.split(/\s+/).filter(Boolean);
}

function lineSimilarity(a, b) {
    const wordsA = extractRawWords(a);
    const wordsB = extractRawWords(b);
    if (wordsA.length === 0 || wordsB.length === 0) return 0;

    const setB = new Set(wordsB);
    let shared = 0;
    for (const w of wordsA) {
        if (setB.has(w)) shared++;
    }
    if (shared > 0) {
        return shared * 10 + (wordsA[0] === wordsB[0] ? 2 : 0);
    }

    const normA = wordsA.join(' ').toLowerCase();
    const normB = wordsB.join(' ').toLowerCase();
    let commonPrefix = 0;
    const minLen = Math.min(normA.length, normB.length);
    while (commonPrefix < minLen && normA[commonPrefix] === normB[commonPrefix]) {
        commonPrefix++;
    }
    return commonPrefix >= 2 ? commonPrefix : 0;
}

function wordSimilarity(a, b) {
    const sa = String(a || '').toLowerCase();
    const sb = String(b || '').toLowerCase();
    if (!sa || !sb) return 0;
    let commonPrefix = 0;
    const minLen = Math.min(sa.length, sb.length);
    while (commonPrefix < minLen && sa[commonPrefix] === sb[commonPrefix]) {
        commonPrefix++;
    }
    if (commonPrefix > 0) return commonPrefix * 2;
    return sa[0] === sb[0] ? 1 : 0;
}

function cloneJson(obj) {
    return obj ? JSON.parse(JSON.stringify(obj)) : obj;
}

function isLineConfigEmpty(cfg) {
    if (!cfg || typeof cfg !== 'object') return true;
    return Object.keys(cfg).length === 0;
}

function isWordOverrideEmpty(ov) {
    if (!ov || typeof ov !== 'object') return true;
    const hasMargin = !!ov.marginLeft;
    const hasStretch = !!(ov.stretch && Math.abs(ov.stretch - 1) > 0.005);
    const hasWeight = !!ov.weight;
    const hasManual = !!ov.manualStretch;
    const hasAuto = !!ov.autoStretch;
    return !(hasMargin || hasStretch || hasWeight || hasManual || hasAuto);
}

/**
 * Reconciles lineDotConfigs, wordDotConfigs, and wordLayout when the input text changes.
 *
 * @param {{
 *   prevLines: string[],
 *   newLines: string[],
 *   lineDotConfigs: Record<string, any>,
 *   wordDotConfigs: Record<string, any>,
 *   wordLayout: Record<string, Record<string, any>>,
 *   deletedLineCache?: Array<{ textKey: string, lineDotConfig?: any, wordDotConfigs?: Record<string, any>, wordLayout?: Record<string, any> }>,
 *   getFirstCharUnit?: (word: string) => string,
 *   maxDeletedCache?: number
 * }} params
 */
export function reconcileWorkspaceState(params) {
    const prevLines = Array.isArray(params.prevLines) ? params.prevLines : [];
    const newLines = Array.isArray(params.newLines) ? params.newLines : [];
    const oldLineDotConfigs = params.lineDotConfigs || {};
    const oldWordDotConfigs = params.wordDotConfigs || {};
    const oldWordLayout = params.wordLayout || {};
    const deletedLineCache = Array.isArray(params.deletedLineCache) ? params.deletedLineCache.slice() : [];
    const getFirstCharUnit = params.getFirstCharUnit || (s => String(s || '').trim().charAt(0));
    const maxDeletedCache = params.maxDeletedCache || 30;

    const lineDiff = diffSequence(prevLines, newLines, {
        isEqual: (a, b) => a === b,
        similarity: lineSimilarity
    });

    const newLineDotConfigs = {};
    const newWordDotConfigs = {};
    const newWordLayout = {};
    const lineIndexMap = {};

    // Helper to collect all wordDotConfigs belonging to an old line index
    const oldWordDotsByLine = {};
    for (const [key, cfg] of Object.entries(oldWordDotConfigs)) {
        const sep = key.indexOf('_');
        if (sep === -1) continue;
        const lIdx = key.slice(0, sep);
        const wIdx = key.slice(sep + 1);
        if (!oldWordDotsByLine[lIdx]) oldWordDotsByLine[lIdx] = {};
        oldWordDotsByLine[lIdx][wIdx] = cfg;
    }

    function pushCachedLine(textKey, lineCfg, lineLayout, lineWordDots) {
        if (!textKey) return;
        const hasLineCfg = lineCfg && !isLineConfigEmpty(lineCfg);
        const hasLayout = lineLayout && Object.keys(lineLayout).length > 0;
        const hasWordDots = lineWordDots && Object.keys(lineWordDots).length > 0;
        if (!hasLineCfg && !hasLayout && !hasWordDots) return;
        deletedLineCache.push({
            textKey,
            lineDotConfig: hasLineCfg ? cloneJson(lineCfg) : null,
            wordDotConfigs: hasWordDots ? cloneJson(lineWordDots) : null,
            wordLayout: hasLayout ? cloneJson(lineLayout) : null
        });
        if (deletedLineCache.length > maxDeletedCache) {
            deletedLineCache.splice(0, deletedLineCache.length - maxDeletedCache);
        }
    }

    function popCachedLine(textKey) {
        if (!textKey) return null;
        for (let c = deletedLineCache.length - 1; c >= 0; c--) {
            if (deletedLineCache[c].textKey === textKey) {
                return deletedLineCache.splice(c, 1)[0];
            }
        }
        return null;
    }

    function applyCachedLine(entry, targetIdx, mergeExistingLineCfg) {
        if (!entry) return;
        if (entry.lineDotConfig) {
            const restored = cloneJson(entry.lineDotConfig);
            newLineDotConfigs[targetIdx] = mergeExistingLineCfg
                ? Object.assign(restored, newLineDotConfigs[targetIdx] || {})
                : restored;
        }
        if (entry.wordLayout) {
            newWordLayout[targetIdx] = cloneJson(entry.wordLayout);
        }
        if (entry.wordDotConfigs) {
            for (const [wIdx, wCfg] of Object.entries(entry.wordDotConfigs)) {
                newWordDotConfigs[`${targetIdx}_${wIdx}`] = cloneJson(wCfg);
            }
        }
    }

    // 1. Remap matched lines (both exact and edited)
    for (const match of lineDiff.matches) {
        const { oldIdx, newIdx, kind } = match;
        lineIndexMap[oldIdx] = newIdx;

        const oldLineText = prevLines[oldIdx] || '';
        const newLineText = newLines[newIdx] || '';
        const oldLineCfg = oldLineDotConfigs[oldIdx];
        const oldLineLayout = oldWordLayout[oldIdx];
        const oldLineWordDots = oldWordDotsByLine[String(oldIdx)];

        if (kind === 'exact') {
            if (oldLineCfg && !isLineConfigEmpty(oldLineCfg)) {
                newLineDotConfigs[newIdx] = cloneJson(oldLineCfg);
            }
            if (oldLineLayout && Object.keys(oldLineLayout).length > 0) {
                newWordLayout[newIdx] = cloneJson(oldLineLayout);
            }
            if (oldLineWordDots) {
                for (const [wIdx, wCfg] of Object.entries(oldLineWordDots)) {
                    newWordDotConfigs[`${newIdx}_${wIdx}`] = cloneJson(wCfg);
                }
            }
            continue;
        }

        // Line was edited in place
        const oldWords = extractRawWords(oldLineText);
        const newWords = extractRawWords(newLineText);
        const oldFirstChar = getFirstCharUnit(oldLineText);
        const newFirstChar = getFirstCharUnit(newLineText);

        // If a non-empty line with customizations was wiped completely blank, snapshot it for Ctrl+Z
        if (oldWords.length > 0 && newWords.length === 0) {
            pushCachedLine(oldLineText.trim(), oldLineCfg, oldLineLayout, oldLineWordDots);
        }

        // Preserve line-level dotting settings (spaces, linesCount, fullDot, outline, repetitions)
        if (oldLineCfg && !isLineConfigEmpty(oldLineCfg)) {
            const copiedLineCfg = cloneJson(oldLineCfg);
            if (oldFirstChar !== newFirstChar) {
                delete copiedLineCfg.customDots;
                delete copiedLineCfg.dotConfigId;
                // Recompute isCustom flag if only dotConfigId/customDots made it custom
                const hasOtherCustom = (
                    copiedLineCfg.spaces !== undefined ||
                    copiedLineCfg.linesCount !== undefined ||
                    copiedLineCfg.repetitions !== undefined ||
                    copiedLineCfg.fullDot !== undefined ||
                    copiedLineCfg.outline !== undefined
                );
                if (!hasOtherCustom) {
                    copiedLineCfg.isCustom = false;
                }
            }
            if (!isLineConfigEmpty(copiedLineCfg) && (copiedLineCfg.isCustom || copiedLineCfg.dotConfigId || copiedLineCfg.customDots)) {
                newLineDotConfigs[newIdx] = copiedLineCfg;
            }
        }

        // Diff words within the edited line so untouched words keep their layout & dots
        if (oldWords.length > 0 && newWords.length > 0) {
            const wordDiff = diffSequence(oldWords, newWords, {
                isEqual: (a, b) => a === b,
                similarity: wordSimilarity
            });
            const remappedLineLayout = {};

            for (const wm of wordDiff.matches) {
                const oldWKey = String(wm.oldIdx);
                const newWKey = String(wm.newIdx);

                if (oldLineLayout && oldLineLayout[oldWKey] && !isWordOverrideEmpty(oldLineLayout[oldWKey])) {
                    remappedLineLayout[newWKey] = cloneJson(oldLineLayout[oldWKey]);
                }

                if (oldLineWordDots && oldLineWordDots[oldWKey]) {
                    if (wm.kind === 'exact' || getFirstCharUnit(oldWords[wm.oldIdx]) === getFirstCharUnit(newWords[wm.newIdx])) {
                        newWordDotConfigs[`${newIdx}_${newWKey}`] = cloneJson(oldLineWordDots[oldWKey]);
                    }
                }
            }

            if (Object.keys(remappedLineLayout).length > 0) {
                newWordLayout[newIdx] = remappedLineLayout;
            }
        } else if (oldWords.length === 0 && newWords.length > 0) {
            // Blank line restored via Ctrl+Z (e.g. clearing line text then undoing)
            applyCachedLine(popCachedLine(newLineText.trim()), newIdx, true);
        }
    }

    // 2. Cache deleted non-empty lines for Undo (Ctrl+Z) recovery
    for (const oldIdx of lineDiff.deletedOldIndices) {
        pushCachedLine(
            (prevLines[oldIdx] || '').trim(),
            oldLineDotConfigs[oldIdx],
            oldWordLayout[oldIdx],
            oldWordDotsByLine[String(oldIdx)]
        );
    }

    // 3. Restore from tombstone cache if a deleted line reappears (e.g., Ctrl+Z)
    for (const newIdx of lineDiff.insertedNewIndices) {
        applyCachedLine(popCachedLine((newLines[newIdx] || '').trim()), newIdx, false);
    }

    return {
        lineDotConfigs: newLineDotConfigs,
        wordDotConfigs: newWordDotConfigs,
        wordLayout: newWordLayout,
        lineIndexMap,
        prevLines: newLines.slice(),
        deletedLineCache
    };
}
