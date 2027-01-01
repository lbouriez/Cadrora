-- Pure Lua 5.1. The input is data, never a Lua chunk or a path to a photo.
local M = {}

-- Lua 5.1 has no utf8 library. Reject malformed strings before passing
-- them to Lightroom dialogs. Count UTF-16 units like the filename schema.
local function validName(name)
    if name == '' or #name > 2048 or name == '.' or name == '..' or name:find('[%c/\\]') then return false end
    local i, units = 1, 0
    while i <= #name do
        local a, b = name:byte(i, i+1)
        local width = 1
        if a >= 128 then
            if not b or a < 194 or a > 244 then return false end
            if (a == 194 and b < 160) or (a == 224 and b < 160) or (a == 237 and b >= 160)
                or (a == 240 and b < 144) or (a == 244 and b > 143) then return false end
            width = a < 224 and 2 or a < 240 and 3 or 4
            for j = i+1, i+width-1 do
                local c = name:byte(j)
                if not c or c < 128 or c > 191 then return false end
            end
        end
        units = units + (width == 4 and 2 or 1)
        if units > 512 then return false end
        i = i + width
    end
    return true
end

function M.parse(bytes)
    if type(bytes) ~= 'string' or #bytes > 4194304 or string.find(bytes, '%z') then return nil end
    local data = bytes:gsub('\r\n', '\n')
    local first = data:find('\n', 1, true)
    if not first or first > 160 or data:sub(-1) ~= '\n' then return nil end
    local lang, slug, kind, count = data:sub(1, first - 1):match(
        '^CADRORA/1\t(%a%a)\t([a-z0-9%-]+)\t([a-z0-9]+)\t(%d+)$')
    if (lang ~= 'en' and lang ~= 'fr') or #slug > 100 or slug:find('^%-') or slug:find('%-$') or slug:find('%-%-') then return nil end
    if kind ~= 'favorites' and kind ~= 'retouch' and not kind:match('^v[1-9]%d*$') then return nil end
    count = tonumber(count)
    if count < 1 or count > 10000 then return nil end
    local names = {}
    for name in data:sub(first + 1):gmatch('([^\n]*)\n') do
        if #names >= count or not validName(name) then return nil end
        names[#names + 1] = name
    end
    if #names ~= count then return nil end
    return { lang = lang, slug = slug, kind = kind, names = names }
end

-- Keep punctuation, whitespace, accents and all but the final extension.
local function key(name)
    local stem = name:match('^(.+)%.[^.]+$') or name
    return (stem:gsub('[A-Z]', string.lower))
end

-- Restrict the lookup to the photographer's selection. A collision in either
-- direction is ambiguous, even if one candidate happens to be a JPEG.
function M.match(names, photos, leaf)
    local wanted, matches, duplicates = {}, {}, {}
    for _, name in ipairs(names) do
        local id = key(name)
        if wanted[id] then duplicates[id] = true end
        wanted[id] = true
    end
    for _, photo in ipairs(photos) do
        local name = leaf(photo)
        if name then
            local id = key(name)
            if wanted[id] then
                if matches[id] then duplicates[id] = true end
                matches[id] = photo
            end
        end
    end
    local found, missing, ambiguous = {}, {}, {}
    for _, name in ipairs(names) do
        local id = key(name)
        if duplicates[id] then ambiguous[#ambiguous + 1] = name
        elseif matches[id] then found[#found + 1] = matches[id]
        else missing[#missing + 1] = name end
    end
    return found, missing, ambiguous
end

return M
