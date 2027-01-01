-- Render locally. The photographer chooses the gallery in an authenticated browser.
local App = import 'LrApplication'
local Date = import 'LrDate'
local Dialogs = import 'LrDialogs'
local ExportSession = import 'LrExportSession'
local Files = import 'LrFileUtils'
local Paths = import 'LrPathUtils'
local Tasks = import 'LrTasks'
local Progress = import 'LrProgressScope'
local title = LOC "$$$/Cadrora/Name=Cadrora (BETA)"
local progress

local function warn()
    Dialogs.message(title, LOC "$$$/Cadrora/Failed=Export incomplete. Check the destination folder, available space and originals before trying again. No files were sent.", 'warning')
end

local function run()
    local catalog = App.activeCatalog()
    if not catalog:getTargetPhoto() then
        Dialogs.message(title, LOC "$$$/Cadrora/Choose=Select the edited originals in the Library first.", 'info')
        return
    end
    local photos = catalog:getTargetPhotos()
    if #photos < 1 or #photos > 10000 then
        Dialogs.message(title, LOC "$$$/Cadrora/Limit=Select between 1 and 10,000 photos.", 'warning')
        return
    end
    local meta = catalog:batchGetRawMetadata(photos, { 'path', 'isVirtualCopy', 'fileFormat' })
    local seen = {}
    for _, photo in ipairs(photos) do
        local row = meta[photo]
        local leaf = row and row.path and Paths.leafName(row.path)
        local stem = leaf and leaf:match('^(.+)%.[^%.]+$')
        local name = stem and stem:gsub('[A-Z]', string.lower)
        if not name or name:find('[%c/\\]') or seen[name] or row.isVirtualCopy or row.fileFormat == 'VIDEO' then
            Dialogs.message(title, LOC "$$$/Cadrora/Unique=Select original photos with distinct filenames. Exclude videos and virtual copies.", 'warning')
            return
        end
        seen[name] = photo
    end
    local roots = Dialogs.runOpenPanel {
        title = LOC "$$$/Cadrora/Parent=Choose where to create the Cadrora folder",
        canChooseFiles = false, canChooseDirectories = true, canCreateDirectories = true, allowsMultipleSelection = false
    }
    if not roots or not roots[1] then return end
    local base = 'Cadrora-' .. Date.timeToUserFormat(Date.currentTime(), '%Y%m%d-%H%M%S')
    local dest = Paths.child(roots[1], base)
    local suffix = 1
    while Files.exists(dest) do
        suffix = suffix + 1
        dest = Paths.child(roots[1], base .. '-' .. suffix)
    end
    if Dialogs.confirm(title, string.format(LOC "$$$/Cadrora/Render=Prepare %d edited JPEGs (sRGB, up to 3840 px) in a new local folder?", #photos)
        .. '\n\n' .. dest, LOC "$$$/Cadrora/Proceed=Prepare", LOC "$$$/Cadrora/Cancel=Cancel") ~= 'ok' then return end
    if Files.exists(dest) then return warn() end
    if not Files.createAllDirectories(dest) or Files.exists(dest) ~= 'directory' then return warn() end
    progress = Progress { title = title }
    progress:setCancelable(true)
    local session = ExportSession {
        photosToExport = photos,
        exportSettings = {
            LR_export_destinationType = 'specificFolder',
            LR_export_destinationPathPrefix = dest,
            LR_export_useSubfolder = false,
            LR_format = 'JPEG', LR_export_colorSpace = 'sRGB', LR_jpeg_quality = 0.9,
            LR_size_doConstrain = true, LR_size_resizeType = 'longEdge',
            LR_size_units = 'pixels', LR_size_maxWidth = 3840, LR_size_maxHeight = 3840,
            LR_size_doNotEnlarge = true, LR_renamingTokensOn = false,
            LR_collisionHandling = 'ask', LR_useWatermark = false,
            LR_minimizeEmbeddedMetadata = true, LR_removeLocationMetadata = true, LR_removeFaceMetadata = true,
        },
    }
    local names = {}
    for _, rendition in session:renditions { progressScope = progress, stopIfCanceled = true } do
        local ok, path = rendition:waitForRender()
        if progress:isCanceled() then break end
        if not ok or not path then return warn() end
        local name = Paths.leafName(path)
        local key = name:gsub('[A-Z]', string.lower):match('^(.+)%.jpe?g$')
        if not key or seen[key] ~= rendition.photo or not seen[key]
            or path ~= Paths.child(dest, name) or Files.exists(path) ~= 'file' then return warn() end
        seen[key] = nil
        names[#names+1] = name
    end
    if progress:isCanceled() then
        Dialogs.message(title, LOC "$$$/Cadrora/Cancelled=Preparation cancelled. Any JPEGs remain in the folder without a receipt. Run the plug-in again to create a new folder.", 'info')
        return
    end
    progress:done()
    progress = nil
    if #names ~= #photos then return warn() end
    -- Only a completed export gets a receipt. No paths, URLs, passwords or catalog metadata.
    local manifest = 'CADRORA-JPEG/1\t' .. #names .. '\n' .. table.concat(names, '\n') .. '\n'
    if #manifest > 4194304 then return warn() end
    local index = Paths.child(dest, 'Cadrora.txt')
    if Files.exists(index) then return warn() end
    local file = assert(io.open(index, 'wb'))
    local written = file:write(manifest)
    local closed = file:close()
    if not written or not closed then return warn() end
    Dialogs.message(title, LOC "$$$/Cadrora/Ready=In the Cadrora admin, open your gallery, choose Lightroom Classic and select this folder. Review the count before sending."
        .. '\n\n' .. dest, 'info')
end

Tasks.startAsyncTask(function()
    local ok = Tasks.pcall(run)
    if progress then progress:done() end
    if not ok then warn() end
end)
