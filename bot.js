const fs = require('fs')
const mineflayer = require('mineflayer')
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder')

const configPath = fs.existsSync('./config.json') ? './config.json' : './config.example.json'
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'))

const OWNER_PLACEHOLDER = '你的Minecraft帳號名稱'
const ownerConfigured = Boolean(config.owner) && config.owner !== OWNER_PLACEHOLDER

if (configPath.endsWith('config.example.json')) {
  console.log('[bot] 提醒：你還沒建立 config.json，目前用的是範例設定（localhost / 離線模式）。')
  console.log('[bot] 請把 config.example.json 複製成 config.json，改好伺服器位址、版本和 owner 再啟動。')
}
if (!ownerConfigured) {
  console.log('[bot] 警告：config 的 owner 還沒填你的 Minecraft 名稱，指令不會執行。')
}

let bot = null
let reconnectTimer = null
let reconnectDelayMs = 5000
let stopping = false

function createBot () {
  bot = mineflayer.createBot({
    host: config.host,
    port: config.port || 25565,
    username: config.username,
    auth: config.auth || 'offline',
    version: config.version || false
  })

  bot.loadPlugin(pathfinder)
  let following = null
  let eating = false

  function stopAll () {
    following = null
    bot.pathfinder.setGoal(null)
    bot.clearControlStates()
  }

  function targetPlayer (name) {
    return bot.players[name]?.entity || null
  }

  async function eatFood () {
    if (eating) return false
    const foods = bot.registry?.foodsByName || {}
    const item = bot.inventory.items().find(i => foods[i.name])
    if (!item) return false
    eating = true
    try {
      await bot.equip(item, 'hand')
      await bot.consume()
      return true
    } finally {
      eating = false
    }
  }

  bot.once('spawn', () => {
    reconnectDelayMs = 5000
    const movements = new Movements(bot)
    movements.canDig = false
    bot.pathfinder.setMovements(movements)
    console.log(`[bot] 已登入 ${config.host}:${config.port || 25565}，位置 ${bot.entity.position}`)
    bot.chat(ownerConfigured
      ? '毛毛陪玩機器人上線了，輸入 !help 看指令'
      : '毛毛陪玩機器人上線了，但 owner 還沒設定，請先在 config.json 填你的 Minecraft 名稱')
  })

  bot.on('health', async () => {
    if (config.autoEat === false) return
    if (bot.food <= 6 && bot.health > 0) {
      const ate = await eatFood().catch(() => false)
      if (ate) bot.chat(`肚子餓了，我吃了一點東西（飢餓 ${bot.food}）`)
    }
  })

  bot.on('chat', async (username, message) => {
    if (username === bot.username) return
    const [cmd, ...args] = message.trim().split(/\s+/)
    if (!cmd.startsWith('!')) return
    if (!ownerConfigured) {
      bot.chat('owner 還沒設定，請在 config.json 把 owner 改成你的 Minecraft 名稱後重啟我')
      return
    }
    if (username !== config.owner) return
    try {
      switch (cmd) {
        case '!help':
          bot.chat('指令: !follow 跟隨你 | !come 過來 | !stop 停止 | !jump 跳 | !look 看你 | !pos 我的座標 | !inv 背包 | !eat 吃東西 | !drop 丟出身上物品 | !say <文字> 說話')
          break
        case '!follow': {
          const entity = targetPlayer(username)
          if (!entity) { bot.chat('我看不到你，你可能不在附近'); break }
          following = username
          bot.pathfinder.setGoal(new goals.GoalFollow(entity, 2), true)
          bot.chat(`好，我跟著 ${username}`)
          break
        }
        case '!come': {
          const entity = targetPlayer(username)
          if (!entity) { bot.chat('我看不到你'); break }
          following = null
          const p = entity.position
          await bot.pathfinder.goto(new goals.GoalNear(p.x, p.y, p.z, 2))
          bot.chat('我到了')
          break
        }
        case '!goto': {
          const [x, y, z] = args.map(Number)
          if ([x, y, z].some(Number.isNaN)) { bot.chat('用法: !goto x y z'); break }
          following = null
          await bot.pathfinder.goto(new goals.GoalNear(x, y, z, 1))
          bot.chat('到達指定座標附近')
          break
        }
        case '!stop':
          stopAll()
          bot.chat('停下來了')
          break
        case '!jump':
          bot.setControlState('jump', true)
          setTimeout(() => bot.setControlState('jump', false), 350)
          break
        case '!look': {
          const entity = targetPlayer(username)
          if (entity) await bot.lookAt(entity.position.offset(0, entity.height, 0), true)
          break
        }
        case '!pos': {
          const p = bot.entity.position
          bot.chat(`我在 ${Math.floor(p.x)}, ${Math.floor(p.y)}, ${Math.floor(p.z)}，血量 ${bot.health}，飢餓 ${bot.food}`)
          break
        }
        case '!inv': {
          const items = bot.inventory.items()
          bot.chat(items.length ? '背包: ' + items.map(i => `${i.name} x${i.count}`).join(', ') : '我身上沒有東西')
          break
        }
        case '!eat': {
          const ate = await eatFood()
          bot.chat(ate ? `吃好了，飢餓 ${bot.food}` : '我身上沒有可以吃的東西')
          break
        }
        case '!drop': {
          const items = bot.inventory.items()
          if (!items.length) { bot.chat('我身上沒有東西'); break }
          for (const item of items) await bot.tossStack(item)
          bot.chat(`丟出了 ${items.length} 種物品`)
          break
        }
        case '!say':
          if (args.length) bot.chat(args.join(' '))
          break
      }
    } catch (err) {
      console.error('[bot] 指令錯誤', err)
      bot.chat('剛剛那個動作失敗了，可能路被擋住')
    }
  })

  bot.on('death', () => { console.log('[bot] 死亡，等待重生'); following = null })
  bot.on('kicked', reason => console.log('[bot] 被踢出:', reason))
  bot.on('error', err => console.error('[bot] 錯誤:', err.message))
  bot.on('end', reason => {
    console.log('[bot] 連線結束:', reason)
    if (stopping || config.reconnect === false) return
    console.log(`[bot] ${Math.round(reconnectDelayMs / 1000)} 秒後自動重連（Ctrl+C 可停止）`)
    reconnectTimer = setTimeout(createBot, reconnectDelayMs)
    reconnectDelayMs = Math.min(reconnectDelayMs * 2, 60000)
  })
  return bot
}

process.on('SIGINT', () => {
  stopping = true
  if (reconnectTimer) clearTimeout(reconnectTimer)
  try { bot?.quit() } catch {}
  process.exit(0)
})

createBot()
