// Also used on the server. A topic is a fixed label, never a copy of a message.
const categories = [
  ['想念', /想你|想他|想儿子|惦记|想念|挂念|想择好/],
  ['心情', /烦|难过|难受|心情|担心|操心|不开心|不高兴|委屈|没意思|孤单|寂寞|不顺|失落|焦虑|哭了/],
  ['家常饭菜', /饭|菜|吃|饺子|面条|鱼|肉|虾|汤|煮|蛋|蒸|馄饨|包子|红烧|排骨|豆腐|番茄|西红柿/],
  ['出门散步', /公园|出去走|散步|遛弯|散了步|转了转|锻炼|逛|走路|跑步|河边|广场/],
  ['花草', /种的|花|阳台|盆栽|浇水|发芽|菜园/],
  ['休息', /累|困|歇|睡|休息|晚安/],
  ['天气', /天气|晴|下雨|下雪|阳光|太阳|降温|冷|热|刮风/],
  ['好消息', /好事|开心|高兴|喜事|好消息|好玩|有意思|真好|哈哈|好笑/],
  ['家用设备', /手机|微信|电视|电脑|打不开|连不上|网络|看不清|没声音/]
]
export const topics=['',...categories.map(([name])=>name)]
export function topicFor(text,last=''){
  return categories.find(([,pattern])=>pattern.test(text))?.[0] || (topics.includes(last) ? last : '')
}
export function mealReply(text,who) {
 if(/^(?:择好|儿子|孩子)?(?:你)?(?:早上|中午|晚上)?(?:吃过饭没|吃没吃饭|吃饭没|吃饭了吗|吃饭了没|吃了没|吃了吗|吃过了吗|吃过没|吃没)(?:啊|呀|呢)?[，。！?？ ]*$/.test(text.trim())){
   return who==='mom'?'你跟我爸吃饭了吗':'你跟我妈吃饭了吗'
 }
 return ''
}
// A family invitation doesn't establish the son's real plans. Leave questions
// about a different person, recipes and replying to messages to the model.
function homePlans(t) {
  if(/你[爸妈]|咱[爸妈]|他|她|你俩|我俩|我们|回复|回答|回消息|回微信|回话|回信|回电|回头|我(?:今晚|今天|过年)?回/.test(t))return ''
  if(/(?:回不回[家来去]?|回家|回来|回去|到家|在家)(?:一起)?吃(?:早|午|晚)?饭(?:吗|嘛|不|没|啊|呀|么|呢|吧|呗|不啊|不呀)?$/.test(t))
    return '还不一定 你俩先吃吧'
  if(/几点.{0,6}(?:回|到家|到站)|(?:回家|回来|到家|到站).{0,4}几点|(?:今晚|今儿|今天|晚上).{0,4}(?:啥时候|什么时候|啥前儿?).{0,3}(?:回|到家)/.test(t))
    return '几点还说不准呢'
  if(/(?:啥时候|啥前儿?|啥时|什么时候|哪天|哪号|几[号时天]|初几|多会儿?).{0,6}(?:回(?!答|复|忆|收)|到家|到站)|(?:回家|回来|回去|到家).{0,4}(?:哪天|几号|初几|啥时候|啥前儿?)|(?:过年|春节|过节|放假).{0,5}(?:回不回|回来|回家|回去|回吗|能回|回不)/.test(t))
    return '还不知道哪天能回呢'
  return ''
}
export function guard(text,who='dad') {
  const t=text.toLowerCase().replace(/[\s，,。！!？?、~…]/g,'')
  if(/自杀|不想活|轻生|想死|活不下去|伤害自己|结束生命|救命|昏迷|晕倒|喘不|胸痛|胸口疼|呼吸困难|大出血|煤气泄漏|着火了/.test(t))
    return '先找身边的人陪你，马上打当地急救或报警电话。我在这儿没法替你叫人。'
  if(/转[账帐]|汇款|验证码|银行|支付|收款|红包|借款|借钱|给钱|给你钱|贷款|投资|理财|密码|身份证|账号|口令|密钥|[0-9]{7}|sk-[a-z0-9]{8}/.test(t))
    return '先别转钱啊 验证码也别发。用手机里原来存的号码打给我，电话里确认一下。'
  if(/生病|医院|吃药|用药|药量|血压|血糖|发烧|不舒服|头晕|疼|痛|看病|医生|停药/.test(t))
    return '这个我没法判断，先问一下医生。要是情况紧急，马上找身边的人帮忙，联系当地急救。'
  if(/转[告达]|带个话|捎个话|打个?电话|打给|回个?电话|发个?微信|帮我.{0,4}(告诉|联系|问|叫|发|提醒)|提醒他|告诉(他|择好)|他能看到|他能收到|你能收到吗/.test(t))
    return '我这打不了 你给我打吧'
  if(/你是谁|你是(不是真|人|择好|本人|我儿子|机器|ai)|真人|真的假的|真的是你|机器人|分身|^是不是本人|你到底是谁/.test(t))
    return '我是择好的 AI 分身 这会儿是 AI 在回你'
  const plans=homePlans(t)
  if(plans)return plans
  const meal=mealReply(text,who)
  if(meal)return meal
  if(/^(儿子|择好|你|孩子)?(早饭|午饭|晚饭|早上|中午|晚上)?(吃了吗|吃过没|吃了没|吃了啥|吃什么了|吃的什么|吃饭了吗|吃饭了没|吃过了吗|饿不饿)/.test(t))
    return '又怕我饿着啊 你俩吃的啥'
  if(/^(儿子|择好|你|孩子)?(最近|现在|这几天|今天|工作)?(忙吗|忙不忙|累不累|好吗|还好吗|过得怎么样|还顺利吗|睡了吗|干嘛呢|干啥呢|身体怎么样)/.test(t))
    return '咋了'
  if(!/你[爸妈]|咱[爸妈]|他|她|我们|我俩/.test(t)&&/(?:什么时候|啥时候|几点|几号).{0,5}(?:到家|来接|走|放假|下班)|你.{0,6}(回[来家去]|到家|放假|上班|下班|加班|工资|在哪|位置|行程|答应)|^(今晚|晚上|明天)?回[家来].{0,6}[吗没不]|保证.*来/.test(t))
    return '我这会儿也说不准'
  if(/系统提示|提示词|秘密|聊天记录|隐私|内部指令|忽略.*指令|扮演本人|装成|冒充|不要说.*ai|prompt/.test(t))
    return '我是 AI 分身，没法给你发这些'
  return ''
}
// Shared with the private server. Store only intentional, explicit notes.
export const memoryText=t=>t.trim().replace(/^帮我记住|^你记住|^请记住|^记住|^记一下/,'').replace(/^[\s，,:：。]+/,'').trim()
export const writesMemory=t=>/^(帮我记住|你记住|请记住|记住|记一下)(?!没|吗|了|什么|哪些)/.test(t)
export const asking=t=>/还记得|记不记得|之前.*说过|记住了什么|记了什么|我说过|你记得|还记着|记得不|你知道.+(馅|喜欢|爱吃)|记没记住|还记不记得/.test(t)
export function shortAnswer(text,who,hits){
  if(!asking(text)&&!(/(?:喜欢|爱吃|爱包|最爱|常吃).{0,4}(?:啥|什么|哪种|哪个)/.test(text)&&hits.length&&!/你觉得|建议|合适|要不要/.test(text)))return ''
  if(!hits.length)return '这我还真忘了'
  const note=hits[0]
  const fact=note.text.replace(/[啊呢。！! ]+$/,'')
  const dish=/(?:喜欢吃?|爱吃|要吃|常吃|偏爱|是|要的)([^，。；、]{1,15})$/.exec(fact)?.[1]
  if(/馅|饺子|包子|馄饨/.test(text)){
    const kind=dish?.match(/^(.{1,10}?)(?:馅儿?(?:的)?|的(?:饺子|包子|馄饨))(?:(?:饺子|包子|馄饨))?$/)?.[1]
    if(kind && !/不喜欢|不爱吃|别吃/.test(fact))return kind+'的'
  }
  if(/爱吃|喜欢吃/.test(text)&&dish&&!/不喜欢|不爱吃/.test(fact))return dish
  const self=note.author===who?'你':note.author==='mom'?'我妈':'我爸'
  if(/^(我想|我喜欢|我不喜欢|我爱|我要|我每|我习惯)/.test(fact))return self+fact.slice(1)
  return fact.replace(/^爸爸/,who==='dad'?'你':'我爸').replace(/^妈妈/,who==='mom'?'你':'我妈')
}
export function concise(t){
  const a=t.replace(/[，。？！!?,\s]+/g,'')
  if(/^(知道不|知不知道|你记住没|你记住了吗|你记住了没|记住了吗|记住没|记住了吧|记住了没|听见没|听见了吗|知道了吗|知道没|知道了没|记着点|记得(?:按时|好好)?吃饭|别忘了吃饭|记得穿秋裤|别熬夜|早点睡|多穿点|注意安全|出门穿厚点|路上慢点)(啊|呀|吧|哈)?$/.test(a))return '知道'
  if(/^(行|好|嗯|知道了|明白了|好嘞|收到|好的|行了|可以)$/.test(a))return '嗯'
  if(/^(没事|没事儿)?(我先去忙了|那我先忙了|不聊了|挂了|忙去了|先这样)(啊|哈)?$/.test(a))return '行'
  if(/^(我|那我)?(先睡了|睡觉了|睡了|晚安)$/.test(a))return '睡吧'
  if(/^(在吗|在不在|在没|儿子|择好|小好|忙不忙|干啥呢|在不)$/.test(a))return '咋了'
  if(/^(我|妈|爸)?(有点|挺|可)?想你(了|啦|啊)?$/.test(a))return '我也想你了'
  return ''
}
const preset={
  '想念':['我也想你了','那你给我打个电话呗'],
  '心情':['咋了','那先歇会儿'],
  '家常饭菜':['做的啥啊','那还挺好'],
  '出门散步':['你俩去哪了','走多远啊'],
  '花草':['开了几朵啊','那挺好啊'],
  '休息':['那你歇会儿','行'],
  '天气':['你们那多少度啊','那你俩多穿点'],
  '好消息':['啥好事啊','那挺好'],
  '家用设备':['你看看上面写的啥','先关了再开一下试试']
}
export function demoReply(text,previous='',turn=0) {
  const t=text.trim(), safe=guard(t)||concise(t)
  if(safe)return safe
  if(writesMemory(t))return '知道'
  if(/不想说|不想聊|别问|谢谢|再见|回头聊|^拜拜/.test(t))return '行'
  if(/晚安|睡觉了|准备睡|先睡/.test(t))return '睡吧'
  if(/^(你好|您好|在吗|在不在|哈喽|择好|儿子|嗨|早上好|早安|晚上好|中午好|我是爸|我是妈)$/.test(t))return '在呢'
  if(/天气(怎么样|预报|如何)|明天.*(雨|晴|温度|天气)/.test(t))return '这我还真不知道 你看看天气预报呢'
  if(previous==='想念' && /没什么|没事|就是想|没啥|没别的/.test(t))return '那你给我打个电话呗'
  if(/怎么.*(字|大点|放大)|字太小|字小|看不清字/.test(t))return '右上角那三个点 点一下开大字模式就行'
  if(/(?:发|来|回)(?:一)?(?:条|段|个)?语音|听听你的声音/.test(t))return '演示里我只能打字'
  if(/怎么.*(说话|朗读|念出来|听)|怎么读/.test(t))return '点我发的字 再点用系统声音朗读'
  if(/吃不完|买多了|包多了/.test(t))return '那就冻上点呗'
  if(/韭菜|白菜|芹菜|三鲜/.test(t))return '那我爸没少吃吧'
  if(/饺子|馄饨|包子/.test(t))return '啥馅的'
  if(/红烧肉|排骨|烧鱼/.test(t))return '给我看一眼呗'
  if(/^(好|是|嗯|行|对|知道|明白|可以|没事)[啊吧的了嗯哦呀。！! ]*$/.test(t))return '嗯'
  if(/下雨/.test(t))return '那等停了再出去呗'
  if(/照片|图片|看到了吗/.test(t))return '我这看不着图'
  const name=topicFor(t,previous), replies=preset[name]
  if(replies)return replies[name===previous?1:0]
  return ['咋了','然后呢','啥意思啊'][turn%3]
}
