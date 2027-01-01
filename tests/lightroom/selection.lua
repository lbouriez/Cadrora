-- lua5.1 tests/lightroom/selection.lua from the repository root
local root = 'integrations/lightroom/Cadrora.lrplugin/'
package.path = root .. '?.lua;' .. package.path
local Selection = require 'Selection'
local header = 'CADRORA/1\tfr\tecole-2026\tv2\t'
local example = header .. '4\nDSC_003.JPG\nZoé.№2, été.jpg\nmissing.png\nx.jpeg\n'
local list = assert(Selection.parse(example:gsub('\n','\r\n')))
assert(list.lang == 'fr' and list.slug == 'ecole-2026' and list.kind == 'v2')
assert(Selection.parse('CADRORA/1\ten\tday\tfavorites\t1\nCafé.jpg\n'))
for _, bad in ipairs({ '', 'return os.execute("unsafe")', header .. '0\n', example .. 'extra\n',
    header .. '1\n..\\image\n', header .. '1\n/path.jpg\n', header .. '1\nx\0.jpg\n',
    header .. '1\n\255.jpg\n', header .. '1\n\237\160\128.jpg\n', header .. '1\n' .. string.rep('📷',257) .. '\n',
    header .. '1\n\n', header .. '2\nmissing.jpg\n', header .. '1\na\tb\n', string.rep('a',4194305) }) do
    assert(not Selection.parse(bad))
end
local candidates = { 'dsc_003.CR3', 'Zoé.№2, été.NEF', 'x.CR2', 'x.jpg', 'DSC_0034.CR3' }
local function identity(x) return x end
local matches, missing, ambiguous = Selection.match(list.names, candidates, identity)
assert(#matches == 2 and matches[1] == candidates[1] and matches[2] == candidates[2])
assert(#missing == 1 and missing[1]=='missing.png')
assert(#ambiguous == 1 and ambiguous[1]=='x.jpeg')
assert(#Selection.match({'one.jpg','ONE.png'}, {'one.CR3'}, identity) == 0)

-- Exercise the Lightroom entry point with a mock SDK, including refusal,
-- virtual copies, a pre-existing collection, and optional source selection.
candidates[#candidates + 1] = 'missing.mp4'
local confirm, writes, files, selected, target, prompt = 'cancel', 0, {'sample.cadrora'}, nil, true, nil
local collection = { addPhotos=function(_,photos) assert(#photos==2); selected=photos end }
local catalog = {
    getTargetPhoto=function() return target end,
    getTargetPhotos=function() return candidates end,
    batchGetRawMetadata=function(_,photos)
        local result = {}
        for _,photo in ipairs(photos) do result[photo]={path=photo,isVirtualCopy=photo=='x.jpg'} end
        result['x.CR2'].isVirtualCopy = true
        result['missing.mp4'].fileFormat = 'VIDEO'
        return result
    end,
    withWriteAccessDo=function(_,_,fn) writes=writes+1; fn() end,
    getChildCollections=function() return {{ getName=function() return 'Cadrora - ecole-2026 - v2' end }} end,
    createCollection=function(_,name,parent,existing)
        assert(name=='Cadrora - ecole-2026 - v2 (2)' and not parent and existing==false)
        return collection
    end,
    setActiveSources=function(_,sources) assert(sources[1]==collection) end,
}
local sdk = {
    LrApplication={ activeCatalog=function() return catalog end },
    LrDialogs={
        runOpenPanel=function() return files end,
        confirm=function(_,message) prompt=message; return confirm end,
        message=function(_,_,kind) assert(kind=='info') end,
    },
    LrTasks={startAsyncTask=function(fn) fn() end, pcall=pcall},
    LrFileUtils={readFile=function() return example end, fileAttributes=function() return {fileSize=#example} end},
    LrPathUtils={leafName=identity},
}
function import(name) return assert(sdk[name]) end
function LOC(s) return s end
local function run() dofile(root .. dofile(root .. 'Info.lua').LrLibraryMenuItems[2].file) end
run(); assert(writes==0 and prompt:find('2 sur 4'))
confirm='ok'; run(); assert(writes==1 and selected[1]=='dsc_003.CR3')
target=false; run(); assert(writes==1)
target=true; files=nil; run(); assert(writes==1)
print('Lightroom Classic selection checks passed')
