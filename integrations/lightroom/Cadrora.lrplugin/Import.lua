local App = import 'LrApplication'
local Dialogs = import 'LrDialogs'
local Files = import 'LrFileUtils'
local Paths = import 'LrPathUtils'
local Tasks = import 'LrTasks'
local Selection = require 'Selection'
local title = LOC "$$$/Cadrora/Name=Cadrora (BETA)"

local function summary(title, list)
    if #list == 0 then return '' end
    local lines = {}
    for i = 1, math.min(#list, 5) do lines[i] = list[i] end
    if #list > 5 then lines[6] = '…' end
    return '\n\n' .. title .. ' (' .. #list .. ')\n' .. table.concat(lines, '\n')
end

local function run()
    local catalog = App.activeCatalog()
    if not catalog:getTargetPhoto() then
        Dialogs.message(title, 'Sélectionnez les originaux de la séance avant de lancer le module.\nSelect the session originals before running the plug-in.', 'info')
        return
    end
    local candidates = catalog:getTargetPhotos()
    local files = Dialogs.runOpenPanel {
        title = title .. ' · .cadrora', fileTypes = { 'cadrora' },
        canChooseFiles = true, canChooseDirectories = false, allowsMultipleSelection = false
    }
    if not files or not files[1] then return end
    local attrs = Files.fileAttributes(files[1])
    local data = attrs and attrs.fileSize and attrs.fileSize <= 4194304 and Selection.parse(Files.readFile(files[1]))
    if not data then
        Dialogs.message(title, 'Fichier invalide. Exportez une nouvelle sélection.\nInvalid file. Export the selection again.', 'warning')
        return
    end
    local fr = data.lang == 'fr'
    local function t(a,b) if fr then return a else return b end end
    local metadata = catalog:batchGetRawMetadata(candidates, { 'path', 'isVirtualCopy', 'fileFormat' })
    local found, missing, ambiguous = Selection.match(data.names, candidates, function(photo)
        local m = metadata[photo]
        if m and m.path and not m.isVirtualCopy and m.fileFormat ~= 'VIDEO' then return Paths.leafName(m.path) end
    end)
    local name = 'Cadrora - ' .. data.slug .. ' - ' .. data.kind
    local preview = string.format(t('%d sur %d dans la sélection Lightroom.','%d of %d in the Lightroom selection.'), #found, #data.names)
        .. summary(t('Introuvables','Missing'), missing) .. summary(t('Doublons ignorés','Ambiguous, skipped'), ambiguous)
    if #found == 0 then
        Dialogs.message(name, preview .. t('\nVérifiez les fichiers sélectionnés et leurs noms.', '\nCheck the selected files and their names.'), 'warning')
        return
    end
    if Dialogs.confirm(name, preview .. t('\n\nCréer une collection avec les correspondances uniques ?',
        '\n\nCreate a collection with unique matches only?'), t('Créer','Create'), t('Annuler','Cancel')) ~= 'ok' then return end
    local collection
    catalog:withWriteAccessDo('Cadrora', function()
        -- Never return or modify an existing collection, even on repeated imports.
        local used = {}
        for _, existing in ipairs(catalog:getChildCollections()) do used[existing:getName():lower()] = true end
        local base, n = name, 1
        while used[name:lower()] do
            n = n + 1
            name = base .. ' (' .. n .. ')'
        end
        collection = catalog:createCollection(name, nil, false)
        assert(collection)
        collection:addPhotos(found)
    end)
    assert(collection)
    -- Changing the current view is optional. A failure here must not prompt a second import.
    Tasks.pcall(function() catalog:setActiveSources({ collection }) end)
    Dialogs.message(title, name .. '\n' .. t('Photos ajoutées : ', 'Photos added: ') .. #found, 'info')
end

Tasks.startAsyncTask(function()
    if not Tasks.pcall(run) then
        Dialogs.message(title, 'Vérifiez le fichier et les collections du catalogue avant de réessayer.\nCheck the file and catalog collections before retrying.', 'warning')
    end
end)
