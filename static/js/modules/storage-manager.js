import { dottingManager } from './dotting-manager.js';

/**
 * Storage & Persistence Manager
 * Manages LocalStorage auto-save drafts and `.json` project file import/export.
 */
export const storageManager = {
    SETTINGS_STORAGE_KEY: 'chudep_settings',
    _autoSaveTimer: null,
    _isApplyingState: false,
    _draftBannerTimer: null
};

storageManager.generateFileName = function (layoutPrefix, text, ext = 'png') {
    let cleanText = (text || '')
        .toLowerCase()
        .trim()
        .replace(/[\s\t\n]+/g, '_')
        .replace(/[/\\:*?"<>|#%&{}+,;=~`^!@$()[\].,]/g, '')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '');

    if (!cleanText) cleanText = 'chu_dep';
    let prefix = layoutPrefix || 'blackboard';
    let base = `${prefix}_${cleanText}`;

    const extension = ext.startsWith('.') ? ext : ('.' + ext);
    const maxBaseLen = 50 - extension.length;
    if (base.length > maxBaseLen) {
        base = base.substring(0, maxBaseLen).replace(/_+$/, '');
    }
    return base + extension;
};

storageManager.downloadSvg = function (svgContent, fileName) {
    return new Promise((resolve) => {
        const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = url;
        a.download = fileName.endsWith('.svg') ? fileName : (fileName + '.svg');
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
            if (document.body.contains(a)) {
                document.body.removeChild(a);
            }
            resolve();
        }, 300);
        setTimeout(() => {
            try {
                URL.revokeObjectURL(url);
            } catch (e) {}
        }, 60000);
    });
};

storageManager.downloadCanvasAsPng = function (canvas, fileName) {
    return new Promise((resolve) => {
        const triggerDownload = (url, isBlob) => {
            const a = document.createElement('a');
            a.style.display = 'none';
            a.href = url;
            a.download = fileName;
            document.body.appendChild(a);
            a.click();
            setTimeout(() => {
                if (document.body.contains(a)) {
                    document.body.removeChild(a);
                }
                resolve();
            }, 300);
            if (isBlob) {
                setTimeout(() => {
                    try {
                        URL.revokeObjectURL(url);
                    } catch (e) {}
                }, 60000);
            }
        };

        if (canvas.toBlob) {
            canvas.toBlob(function (blob) {
                if (blob) {
                    const url = URL.createObjectURL(blob);
                    triggerDownload(url, true);
                } else {
                    try {
                        const dataUrl = canvas.toDataURL('image/png');
                        triggerDownload(dataUrl, false);
                    } catch (e) {
                        console.error('Canvas export error:', e);
                        resolve();
                    }
                }
            }, 'image/png');
        } else {
            try {
                const dataUrl = canvas.toDataURL('image/png');
                triggerDownload(dataUrl, false);
            } catch (e) {
                console.error('Canvas export error:', e);
                resolve();
            }
        }
    });
};

storageManager.captureWorkspaceState = function () {
    const $input = $('#input');
    const state = {
        app: "VietnameseHandwritingGenerator",
        version: 1,
        savedAt: new Date().toISOString(),
        text: $input.val() || '',
        sampleSelect: $('#sample-select').val() || '',
        settings: {
            fontSize: $('#font-size-select').val() || '72',
            boardColor: $('#board-color-select').val() || 'black',
            fontColor: $('#font-color-input').val() || '#ffffff',
            weight: $('#weight-checkbox').is(':checked'),
            style: $('#style-checkbox').is(':checked'),
            autoStretch: $('#autostretch-checkbox').is(':checked')
        },
        dotting: {
            enabled: $('#dotting-checkbox').is(':checked'),
            spaces: parseInt($('#dotting-spaces-input').val(), 10) || 2,
            repetitions: parseInt($('#dotting-reps-input').val(), 10) || 5,
            linesCount: parseInt($('#dotting-lines-input').val(), 10) || 1,
            fullDot: $('#dotting-fulldot-checkbox').is(':checked'),
            outline: $('#dotting-outline-select').val() || 'none',
            color: $('#dotting-color-input').val() || '#e53935',
            userCustomGlobalSpaces: dottingManager.userCustomGlobalSpaces !== undefined ? dottingManager.userCustomGlobalSpaces : null,
            userCustomGlobalLinesCount: dottingManager.userCustomGlobalLinesCount !== undefined ? dottingManager.userCustomGlobalLinesCount : null,
            userCustomGlobalFullDot: dottingManager.userCustomGlobalFullDot !== undefined ? dottingManager.userCustomGlobalFullDot : null,
            userCustomGlobalOutline: dottingManager.userCustomGlobalOutline !== undefined ? dottingManager.userCustomGlobalOutline : null,
            lineDotConfigs: JSON.parse(JSON.stringify(dottingManager.lineDotConfigs || {})),
            wordDotConfigs: JSON.parse(JSON.stringify(dottingManager.wordDotConfigs || {}))
        },
        wordLayout: {}
    };

    if (dottingManager.wordLayout && typeof dottingManager.wordLayout === 'object') {
        for (const [lineIdxStr, lineMap] of Object.entries(dottingManager.wordLayout)) {
            if (!lineMap || typeof lineMap !== 'object') continue;
            const lineOverrides = {};
            let hasOverrides = false;
            for (const [wIdxStr, ov] of Object.entries(lineMap)) {
                if (!ov || typeof ov !== 'object') continue;
                const hasStretch = !!(ov.stretch && Math.abs(ov.stretch - 1) > 0.005);
                if (ov.marginLeft || hasStretch || ov.weight) {
                    lineOverrides[wIdxStr] = {
                        marginLeft: ov.marginLeft || null,
                        stretch: hasStretch ? ov.stretch : null,
                        naturalWidth: (hasStretch && ov.naturalWidth) ? ov.naturalWidth : null,
                        weight: ov.weight || null,
                        manualStretch: ov.manualStretch ? true : null,
                        autoStretch: ov.autoStretch ? true : null
                    };
                    hasOverrides = true;
                }
            }
            if (hasOverrides) {
                state.wordLayout[lineIdxStr] = lineOverrides;
            }
        }
    }

    return state;
};

storageManager._applySettingsToUI = function (settings) {
    if (!settings || typeof settings !== 'object') return;

    // Apply boardColor first because changeBoardColor resets default fontSize/weight/color for some layouts
    if (settings.boardColor) {
        $('#board-color-select').val(settings.boardColor);
        if (window.view && typeof window.view.changeBoardColor === 'function') {
            window.view.changeBoardColor(settings.boardColor);
        }
    }
    if (settings.fontSize) {
        $('#font-size-select').val(settings.fontSize);
        if (window.view && typeof window.view.changeFontSize === 'function') {
            window.view.changeFontSize(settings.fontSize);
        }
    }
    if (settings.fontColor) {
        $('#font-color-input').val(settings.fontColor);
        if (window.view && typeof window.view.changeColorText === 'function') {
            window.view.changeColorText(settings.fontColor);
        }
    }
    if (settings.weight !== undefined) {
        $('#weight-checkbox').prop('checked', !!settings.weight);
        if (window.view && typeof window.view.changeWeight === 'function') {
            window.view.changeWeight(!!settings.weight);
        }
    }
    if (settings.style !== undefined) {
        $('#style-checkbox').prop('checked', !!settings.style);
        if (window.view && typeof window.view.changeStyle === 'function') {
            window.view.changeStyle(!!settings.style);
        }
    }
    if (settings.autoStretch !== undefined) {
        $('#autostretch-checkbox').prop('checked', !!settings.autoStretch);
        if (window.view && typeof window.view.changeAutoStretch === 'function') {
            window.view.changeAutoStretch(!!settings.autoStretch);
        }
    }
};

/**
 * Captures the current editor appearance settings (excluding guide dots).
 */
storageManager.captureSettings = function () {
    return {
        fontSize: $('#font-size-select').val() || '72',
        boardColor: $('#board-color-select').val() || 'black',
        fontColor: $('#font-color-input').val() || '#ffffff',
        weight: $('#weight-checkbox').is(':checked'),
        style: $('#style-checkbox').is(':checked'),
        autoStretch: $('#autostretch-checkbox').is(':checked')
    };
};

/**
 * Persists editor appearance settings (size, board type, color, bold, italics, autostretch)
 * to localStorage, intentionally excluding guide dot configuration.
 */
storageManager.saveSettings = function (settings) {
    if (storageManager._isApplyingState && !settings) return null;
    if (typeof localStorage === 'undefined') return null;
    try {
        const raw = settings || storageManager.captureSettings();
        const validSizes = ['72', '37', '36'];
        const validBoards = ['black', 'white', 'white_11x14', 'white_10x14', 'white_14x20', 'blackboard'];
        const fontSizeStr = raw.fontSize !== undefined && raw.fontSize !== null ? String(raw.fontSize) : '72';
        const fontSize = validSizes.includes(fontSizeStr) ? (fontSizeStr === '36' ? '37' : fontSizeStr) : '72';
        const boardColor = validBoards.includes(raw.boardColor) ? raw.boardColor : 'black';
        const fontColor = (typeof raw.fontColor === 'string' && raw.fontColor.trim()) ? raw.fontColor.trim() : '#ffffff';

        const payload = {
            fontSize,
            boardColor,
            fontColor,
            weight: raw.weight !== undefined ? !!raw.weight : true,
            style: !!raw.style,
            autoStretch: !!raw.autoStretch,
            savedAt: new Date().toISOString()
        };
        localStorage.setItem(storageManager.SETTINGS_STORAGE_KEY, JSON.stringify(payload));
        return payload;
    } catch (e) {
        console.warn('Could not save settings to localStorage:', e);
        return null;
    }
};

/**
 * Loads saved editor appearance settings from localStorage (excluding guide dots).
 */
storageManager.loadSettings = function () {
    if (typeof localStorage === 'undefined') return null;
    try {
        const raw = localStorage.getItem(storageManager.SETTINGS_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;

        const validSizes = ['72', '37', '36'];
        const validBoards = ['black', 'white', 'white_11x14', 'white_10x14', 'white_14x20', 'blackboard'];
        const fontSizeStr = parsed.fontSize !== undefined && parsed.fontSize !== null ? String(parsed.fontSize) : '';

        return {
            fontSize: validSizes.includes(fontSizeStr) ? (fontSizeStr === '36' ? '37' : fontSizeStr) : '72',
            boardColor: validBoards.includes(parsed.boardColor) ? parsed.boardColor : 'black',
            fontColor: (typeof parsed.fontColor === 'string' && parsed.fontColor.trim()) ? parsed.fontColor.trim() : '#ffffff',
            weight: parsed.weight !== undefined ? !!parsed.weight : true,
            style: !!parsed.style,
            autoStretch: !!parsed.autoStretch
        };
    } catch (e) {
        console.warn('Could not load settings from localStorage:', e);
        return null;
    }
};

/**
 * Restores remembered editor settings from localStorage into the UI on page load.
 */
storageManager.applySavedSettings = function () {
    const settings = storageManager.loadSettings();
    if (!settings) return false;

    storageManager._isApplyingState = true;
    try {
        storageManager._applySettingsToUI(settings);
        return true;
    } finally {
        storageManager._isApplyingState = false;
    }
};

storageManager.applyWorkspaceState = function (state) {
    if (!state || typeof state !== 'object') return;

    storageManager._isApplyingState = true;

    try {
        if (typeof state.text === 'string') {
            $('#input').val(state.text);
        }
        if (state.sampleSelect !== undefined) {
            $('#sample-select').val(state.sampleSelect);
        }

        if (state.settings) {
            storageManager._applySettingsToUI(state.settings);
        }

        if (state.dotting) {
            const d = state.dotting;
            $('#dotting-checkbox').prop('checked', !!d.enabled);
            if (d.enabled) {
                $('#dotting-options').show();
            } else {
                $('#dotting-options').hide();
            }
            if (d.spaces !== undefined) $('#dotting-spaces-input').val(d.spaces);
            if (d.repetitions !== undefined) $('#dotting-reps-input').val(d.repetitions);
            if (d.linesCount !== undefined) $('#dotting-lines-input').val(d.linesCount);
            if (d.fullDot !== undefined) $('#dotting-fulldot-checkbox').prop('checked', !!d.fullDot);
            if (d.outline !== undefined) $('#dotting-outline-select').val(d.outline);
            if (d.color !== undefined) $('#dotting-color-input').val(d.color);

            dottingManager.userCustomGlobalSpaces = d.userCustomGlobalSpaces !== undefined ? d.userCustomGlobalSpaces : null;
            dottingManager.userCustomGlobalLinesCount = d.userCustomGlobalLinesCount !== undefined ? d.userCustomGlobalLinesCount : null;
            dottingManager.userCustomGlobalFullDot = d.userCustomGlobalFullDot !== undefined ? d.userCustomGlobalFullDot : null;
            dottingManager.userCustomGlobalOutline = d.userCustomGlobalOutline !== undefined ? d.userCustomGlobalOutline : null;
            dottingManager.lineDotConfigs = d.lineDotConfigs ? JSON.parse(JSON.stringify(d.lineDotConfigs)) : {};
            dottingManager.wordDotConfigs = d.wordDotConfigs ? JSON.parse(JSON.stringify(d.wordDotConfigs)) : {};
        } else {
            dottingManager.userCustomGlobalSpaces = null;
            dottingManager.userCustomGlobalLinesCount = null;
            dottingManager.userCustomGlobalFullDot = null;
            dottingManager.userCustomGlobalOutline = null;
            dottingManager.lineDotConfigs = {};
            dottingManager.wordDotConfigs = {};
        }

        dottingManager.wordLayout = (state.wordLayout && typeof state.wordLayout === 'object')
            ? JSON.parse(JSON.stringify(state.wordLayout))
            : {};
        dottingManager.clearNaturalWidths();
        dottingManager.deletedLineCache = [];
        dottingManager.setSnapshotLines(($('#input').val() || '').split('\n'));

        if (window.view && typeof window.view.render === 'function') {
            window.view.render();
        }

        dottingManager.updateDottingLineSelect();
        dottingManager.updateDottingControlsState();
    } finally {
        storageManager._isApplyingState = false;
    }
};

storageManager.triggerAutoSave = function (immediate) {
    if (storageManager._isApplyingState) return;
    if (storageManager._autoSaveTimer) {
        clearTimeout(storageManager._autoSaveTimer);
        storageManager._autoSaveTimer = null;
    }

    const doSave = function () {
        try {
            const state = storageManager.captureWorkspaceState();
            localStorage.setItem('chudep_workspace_draft', JSON.stringify(state));
            localStorage.setItem('handwriting_workspace_draft_v1', JSON.stringify(state));
            $('#btn-menu-restore-draft').show();
        } catch (e) {
            console.warn('Auto-save error:', e);
        }
    };

    if (immediate) {
        doSave();
    } else {
        storageManager._autoSaveTimer = setTimeout(doSave, 500);
    }
};

storageManager.saveWorkspaceToLocalStorage = function () {
    storageManager.triggerAutoSave(true);
};

storageManager.formatDraftTime = function (isoString) {
    if (!isoString) return '';
    try {
        const d = new Date(isoString);
        if (isNaN(d.getTime())) return '';
        const now = new Date();
        const isToday = d.toDateString() === now.toDateString();
        const pad = (n) => String(n).padStart(2, '0');
        const timeStr = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
        if (isToday) {
            return `hôm nay lúc ${timeStr}`;
        }
        return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} lúc ${timeStr}`;
    } catch (_) {
        return '';
    }
};

storageManager.checkDraftOnLoad = function () {
    try {
        const raw = localStorage.getItem('handwriting_workspace_draft_v1') || localStorage.getItem('chudep_workspace_draft');
        if (!raw) return;
        const draft = JSON.parse(raw);
        if (!draft || !draft.text) return;

        $('#btn-menu-restore-draft').show();

        const currentText = ($('#input').val() || '').trim();
        const draftText = (draft.text || '').trim();
        const currentFontSize = $('#font-size-select').val() || '72';
        const currentBoardColor = $('#board-color-select').val() || 'black';
        const hasCustomSettings = draft.settings && (
            (draft.settings.fontSize && draft.settings.fontSize !== currentFontSize) ||
            (draft.settings.boardColor && draft.settings.boardColor !== currentBoardColor)
        );
        const hasDotting = draft.dotting && draft.dotting.enabled;
        const hasWordOverrides = draft.wordLayout && Object.keys(draft.wordLayout).length > 0;
        const hasCustomText = draftText.length > 0 && draftText !== currentText;

        if (hasCustomText || hasCustomSettings || hasDotting || hasWordOverrides) {
            const timeDesc = storageManager.formatDraftTime(draft.savedAt);
            const msg = timeDesc ? `Phát hiện bản nháp chưa lưu (${timeDesc}).` : 'Phát hiện bản nháp chưa lưu.';
            $('#draft-banner-text').text(msg);
            $('#draft-banner').slideDown(200);

            if (storageManager._draftBannerTimer) clearTimeout(storageManager._draftBannerTimer);
            storageManager._draftBannerTimer = setTimeout(function () {
                storageManager.dismissDraftNotification();
            }, 10000);
        }
    } catch (e) {
        console.warn('Draft check error:', e);
    }
};

storageManager.dismissDraftNotification = function () {
    if (storageManager._draftBannerTimer) {
        clearTimeout(storageManager._draftBannerTimer);
        storageManager._draftBannerTimer = null;
    }
    $('#draft-banner').slideUp(180);
};

storageManager.restoreSavedDraft = function () {
    try {
        const raw = localStorage.getItem('handwriting_workspace_draft_v1') || localStorage.getItem('chudep_workspace_draft');
        if (!raw) {
            alert('Không tìm thấy bản nháp đã lưu.');
            return;
        }
        const state = JSON.parse(raw);
        storageManager.applyWorkspaceState(state);
        storageManager.saveSettings();
        storageManager.dismissDraftNotification();
    } catch (e) {
        console.error('Lỗi khi khôi phục bản nháp:', e);
        alert('Không thể khôi phục bản nháp: ' + e.message);
    }
};

storageManager.resetToDefault = function () {
    if (confirm('Bạn có chắc chắn muốn đặt lại bài viết về mặc định? Mọi thay đổi hiện tại trên bảng sẽ bị xóa.')) {
        try {
            localStorage.removeItem('chudep_workspace_draft');
            localStorage.removeItem('handwriting_workspace_draft_v1');
            localStorage.removeItem(storageManager.SETTINGS_STORAGE_KEY);
        } catch (_) {}
        storageManager.applyWorkspaceState({
            text: "Nét chữ nết người",
            sampleSelect: "",
            settings: {
                fontSize: '72',
                boardColor: 'black',
                fontColor: '#ffffff',
                weight: true,
                style: false,
                autoStretch: false
            },
            dotting: {
                enabled: false,
                spaces: 2,
                repetitions: 5,
                linesCount: 1,
                fullDot: true,
                outline: 'none',
                color: '#e53935'
            },
            wordLayout: {}
        });
        $('#btn-menu-restore-draft').hide();
        storageManager.dismissDraftNotification();
    }
};

storageManager.generateProjectFileName = function (text) {
    let cleanText = (text || '')
        .toLowerCase()
        .trim()
        .replace(/[\s\t\n]+/g, '_')
        .replace(/[/\\:*?"<>|#%&{}+,;=~`^!@$()[\].,]/g, '')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '');

    if (!cleanText) cleanText = 'bai_tap';
    if (cleanText.length > 35) {
        cleanText = cleanText.substring(0, 35).replace(/_+$/, '');
    }

    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const yyyy = now.getFullYear();
    const mm = pad(now.getMonth() + 1);
    const dd = pad(now.getDate());
    const hh = pad(now.getHours());
    const min = pad(now.getMinutes());

    return `chudep_${cleanText}_${yyyy}${mm}${dd}-${hh}${min}.json`;
};

storageManager.exportProjectFile = function () {
    try {
        const state = storageManager.captureWorkspaceState();
        const firstLine = ($('#input').val() || '').split('\n').map(l => l.trim()).filter(l => l.length > 0)[0] || '';
        const fileName = storageManager.generateProjectFileName(firstLine);
        const jsonStr = JSON.stringify(state, null, 2);

        const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
        console.error('Lỗi khi xuất tệp dự án:', e);
        alert('Không thể xuất tệp dự án: ' + e.message);
    }
};

storageManager.importProjectFile = function (file) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.json') && file.type !== 'application/json') {
        alert('Vui lòng chọn tệp có định dạng .json');
        return;
    }
    const reader = new FileReader();
    reader.onload = function (e) {
        try {
            const state = JSON.parse(e.target.result);
            if (!state || typeof state !== 'object' || Array.isArray(state)) {
                throw new Error('Dữ liệu JSON không đúng định dạng đối tượng.');
            }
            if (state.app !== 'VietnameseHandwritingGenerator' && typeof state.text !== 'string' && !state.settings) {
                throw new Error('Tệp này không phải là tệp dự án bài tập Viết Chữ Đẹp.');
            }
            storageManager.applyWorkspaceState(state);
            storageManager.saveSettings();

            localStorage.setItem('chudep_workspace_draft', JSON.stringify(state));
            localStorage.setItem('handwriting_workspace_draft_v1', JSON.stringify(state));
            $('#btn-menu-restore-draft').show();
            storageManager.dismissDraftNotification();
        } catch (err) {
            console.error('Lỗi nạp tệp dự án:', err);
            alert('Không thể mở tệp dự án: ' + (err.message || 'Cấu trúc không hợp lệ'));
        }
    };
    reader.readAsText(file, 'utf-8');
};

storageManager.setupProjectDragAndDrop = function () {
    $(window).off('dragover.projectDrop dragleave.projectDrop drop.projectDrop');

    $(window).on('dragover.projectDrop', function (e) {
        e.preventDefault();
        e.stopPropagation();
        $('body').addClass('project-drag-active');
    });

    $(window).on('dragleave.projectDrop', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (e.originalEvent.pageX === 0 && e.originalEvent.pageY === 0) {
            $('body').removeClass('project-drag-active');
        }
    });

    $(window).on('drop.projectDrop', function (e) {
        e.preventDefault();
        e.stopPropagation();
        $('body').removeClass('project-drag-active');
        const dt = e.originalEvent.dataTransfer;
        if (dt && dt.files && dt.files.length > 0) {
            storageManager.importProjectFile(dt.files[0]);
        }
    });

    $('#project-file-input').off('change').on('change', function (e) {
        const file = e.target.files && e.target.files[0];
        if (file) {
            storageManager.importProjectFile(file);
        }
        $(this).val('');
    });
};
