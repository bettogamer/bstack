-- bstack · loads the script file an addon gives to ProvingGrounds, outside the game, and prints
-- what it registers: its id, its title and one line per step. tech/wow/proof.js reads the lines.
--
--   lua pg-script.lua <script file>
--
-- The file runs with the two things it asks of the game at load: a frame to wait for the login
-- on, and the bench to register with. Nothing of the addon is there, so a file that touches the
-- addon at load does not load here, and the line says why. The functions of its steps are not run.
-- Lua 5.1 to 5.5, no libraries. One line per fact, tab-separated; the first word says which:
--   error <why>  ·  id <id>  ·  title <title>  ·  step <kind> <bytes of the macro> <text>
local path = arg[1]
if not path then
  io.stderr:write("usage: lua pg-script.lua <script file>\n")
  os.exit(2)
end

local function one(s) return (tostring(s):gsub("[%c]+", " ")) end
local function stop(why)
  print("error\t" .. one(why))
  os.exit(0)
end

local frames, registered = {}, {}
local function frame()
  local f = { handlers = {} }
  return setmetatable(f, { __index = function(_, k)
    if k == "SetScript" then return function(self, name, fn) self.handlers[name] = fn end end
    return function() end
  end })
end

local env = setmetatable({}, { __index = _G })
env._G = env
env.CreateFrame = function()
  frames[#frames + 1] = frame()
  return frames[#frames]
end
env.ProvingGrounds = {
  RegisterScript = function(addon, script)
    registered[#registered + 1] = script
    return true
  end,
}

local chunk, err
if setfenv then
  chunk, err = loadfile(path)
  if chunk then setfenv(chunk, env) end
else
  chunk, err = loadfile(path, "t", env)
end
if not chunk then stop(err) end
local ok, why = pcall(chunk, "Addon", {})
if not ok then stop(why) end
-- The file registers its script when the player logs in.
for _, f in ipairs(frames) do
  local handler = f.handlers.OnEvent
  if handler then
    ok, why = pcall(handler, f, "PLAYER_LOGIN")
    if not ok then stop(why) end
  end
end

if #registered == 0 then stop("the file registered no script: it never called ProvingGrounds.RegisterScript") end
if #registered > 1 then stop("the file registers " .. #registered .. " scripts, and a proof is one") end
local script = registered[1]
if type(script) ~= "table" then stop("what the file registers is not a table") end
if type(script.steps) ~= "table" then stop("the script has no `steps` table") end

print("id\t" .. one(script.id == nil and "" or script.id))
print("title\t" .. one(script.title == nil and "" or script.title))
for _, s in ipairs(script.steps) do
  local kind, text, macro = "unknown", "", 0
  if type(s) == "table" then
    if type(s.ask) == "string" then kind, text = "ask", s.ask
    elseif type(s.wait) == "string" then kind, text = "wait", s.wait
    elseif type(s.run) == "function" then kind, text = "run", s.text
    elseif type(s.show) == "function" then kind, text = "show", s.text
    elseif type(s.click) == "string" then kind, text, macro = "click", s.text, #s.click
    end
  end
  print("step\t" .. kind .. "\t" .. macro .. "\t" .. one(type(text) == "string" and text or ""))
end
