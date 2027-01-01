-- Test the export adapter with the subset of the Classic SDK it consumes.
local source = 'integrations/lightroom/Cadrora.lrplugin/Export.lua'
local photos = { { path = 'Sun.RAW' }, { path = 'Été.DNG' } }
local messages, folders, receipt, settings, answer, incomplete, writes = {}, {}, nil, nil, 'ok', false, 0
local cancelRender, swapped, finished, failedDir = false, false, 0, false
local catalog = {
    getTargetPhoto = function() return photos[1] end,
    getTargetPhotos = function() return photos end,
    batchGetRawMetadata = function() return { [photos[1]] = photos[1], [photos[2]] = photos[2] } end,
}
local sdk = {
    LrDate = { currentTime = function() return 0 end, timeToUserFormat = function() return '20261201-125530' end },
    LrProgressScope = function()
        return { setCancelable = function(_, enabled) assert(enabled) end,
            isCanceled = function() return cancelRender end, done = function() finished = finished + 1 end }
    end,
    LrApplication = { activeCatalog = function() return catalog end },
    LrTasks = { startAsyncTask = function(f) f() end, pcall = pcall },
    LrFileUtils = { exists = function(path) return folders[path] or path:match('%.jpg$') and 'file' end,
        createAllDirectories = function(path) if failedDir then return false end; folders[path] = 'directory'; return true end },
    LrPathUtils = { leafName = function(p) return p:match('[^/]+$') end, child = function(p,n) return p .. '/' .. n end },
    LrDialogs = { message = function(_,msg) table.insert(messages, msg) end,
        runOpenPanel = function() return { 'fixture' } end, confirm = function() return answer end },
    LrExportSession = function(config)
        settings = config.exportSettings
        assert(config.photosToExport == photos)
        return { renditions = function(_, opts)
            assert(opts.progressScope and opts.stopIfCanceled)
            local i = 0
            return function()
                i = i+1
                if i>2 or (incomplete and i==2) then return end
                return i, { photo = photos[swapped and 3-i or i], waitForRender = function()
                    return true, settings.LR_export_destinationPathPrefix .. (i==1 and '/Sun.jpg' or '/Été.jpg')
                end }
            end
        end }
    end,
}
function import(name) return assert(sdk[name]) end
function LOC(text) return text:match('=(.+)$') end
io.open = function(path, mode)
    assert(mode == 'wb' and path == settings.LR_export_destinationPathPrefix .. '/Cadrora.txt')
    writes = writes + 1
    return { write = function(_, contents) receipt = contents; return true end, close = function() return true end }
end
local function run() assert(loadfile(source))() end
answer='cancel'; run(); assert(not settings and writes == 0)
answer='ok'; photos[2].isVirtualCopy=true; run(); assert(not settings)
photos[2].isVirtualCopy=false; photos[2].path='sun.dng'; run(); assert(not settings)
photos[2].path='Été.DNG'; photos[2].fileFormat='VIDEO'; run(); assert(not settings)
photos[2].fileFormat='DNG'; failedDir=true; run(); assert(not settings)
failedDir=false; cancelRender=true; run(); assert(finished==1 and not receipt and messages[#messages]:find('cancelled'))
cancelRender=false; swapped=true; run(); assert(finished==2 and not receipt)
swapped=false; incomplete=true; run(); assert(settings and not receipt)
incomplete=false; run()
assert(settings.LR_format == 'JPEG' and settings.LR_export_colorSpace == 'sRGB' and settings.LR_removeLocationMetadata)
assert(settings.LR_size_doNotEnlarge and settings.LR_size_maxWidth == 3840 and not settings.LR_renamingTokensOn)
assert(receipt=='CADRORA-JPEG/1\t2\nSun.jpg\nÉté.jpg\n' and writes==1)
assert(messages[#messages]:find('Cadrora admin'))
local previous=settings.LR_export_destinationPathPrefix
run(); assert(writes==2 and settings.LR_export_destinationPathPrefix~=previous)
print('Lightroom Classic local export checks passed')
