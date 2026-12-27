/**
 * HANZI LAB — Mandarin pedagogy ontology (repair §5), curated by AGENT-PED.
 *
 * OWNED BY AGENT-PED (workstream 3). Module contract (kept stable for parallel
 * workstreams):
 *   - SEPARABLE_VERBS: 20 common 离合词 (帮忙 洗澡 见面 跳舞 睡觉 起床 吃饭
 *     上课 下课 毕业 请假 聊天 唱歌 拍照 游泳 跑步 开会 打电话 结婚 生气)
 *     with verified V+O transforms (帮个忙 → 帮了他一个忙, 洗完澡, 见过一次面,
 *     跳了一会儿舞), constraints (the real traps), and contrasts.
 *   - GRAMMAR_PATTERNS: comparison/perspective structures (更+adj, 对……来说,
 *     对……有帮助, 对……感兴趣, 对……负责, 对……有影响, 和……相比, 比……更……,
 *     越来越……, 与……不同, 除了……以外) with structure formulas, examples,
 *     near-misses and honesty notes.
 *   - curatedCurriculumChapters() + buildCuratedLessons(): two full validated
 *     lessons (Separable Verbs Ⅰ; 对-structures) in the HANZI LAB block format.
 *
 * CURATION POLICY: every Chinese sentence below is real, natural, modern
 * Mandarin; every grammar claim is defensible. Where a pattern is
 * context-dependent, register-sensitive, or where corpora/native usage prefers
 * a rewording, THAT IS STATED in the constraints / near-miss text instead of
 * being papered over. The 帮忙 entry below is the original contract exemplar.
 */
import type {
  CurriculumChapterRow,
  GrammarPatternInfo,
  LessonRow,
  SeparableVerbInfo,
} from '../domain/types';

// ---------------------------------------------------------------------------
// Dataset 1 — separable verbs (离合词)
// ---------------------------------------------------------------------------

export const SEPARABLE_VERBS: SeparableVerbInfo[] = [
  {
    word: '帮忙',
    pinyin: 'bāngmáng',
    verb: '帮',
    object: '忙',
    meaning: 'to help; do (someone) a favor',
    transforms: [
      {
        zh: '你能帮我个忙吗？',
        pinyin: 'nǐ néng bāng wǒ ge máng ma?',
        en: 'Can you do me a favor?',
        note: '个 is the default measure inserted between verb and object.',
      },
      {
        zh: '他昨天帮了我一个大忙。',
        pinyin: 'tā zuótiān bāng le wǒ yí ge dà máng.',
        en: 'He did me a big favor yesterday.',
        note: '了 + measure + adjective-modified object inside the compound.',
      },
      {
        zh: '谢谢你的帮忙。',
        pinyin: 'xièxie nǐ de bāngmáng.',
        en: 'Thanks for your help.',
        note: 'As a NOUN the compound stays whole and takes 的.',
      },
    ],
    constraints: [
      '帮忙 cannot take a direct patient object: say 帮助他/帮他, never *帮忙他 — the object slot inside the compound is already 忙.',
      '了/过/着 go between 帮 and 忙 (帮了忙), never after the whole compound (*帮忙了 is wrong when used as a verb).',
    ],
    contrasts: [
      {
        word: '帮助',
        gloss: 'to help (plain transitive verb)',
        note: '帮助 takes a normal object: 帮助我. 帮忙 carries its own internal object.',
      },
      {
        word: '帮个忙',
        gloss: 'do a favor (colloquial instantiated form)',
        note: 'The separated form with measure 个 — colloquially the default way to count instances.',
      },
    ],
  },
  {
    word: '洗澡',
    pinyin: 'xǐzǎo',
    verb: '洗',
    object: '澡',
    meaning: 'to take a bath / shower; wash oneself',
    transforms: [
      {
        zh: '我昨天晚上洗了个澡，然后就去睡了。',
        pinyin: 'wǒ zuótiān wǎnshang xǐ le ge zǎo, ránhòu jiù qù shuì le.',
        en: 'I took a shower last night and then went straight to sleep.',
        note: '了 + measure 个 inside the compound: 洗 + 了 + 个 + 澡.',
      },
      {
        zh: '洗完澡我们出去吃饭吧。',
        pinyin: 'xǐ wán zǎo wǒmen chūqù chī fàn ba.',
        en: "Let's go out to eat after we shower.",
        note: 'Resultative complement 完 sits between the halves: 洗 + 完 + 澡.',
      },
      {
        zh: '他洗过澡了，正在房间里休息。',
        pinyin: 'tā xǐ guo zǎo le, zhèngzài fángjiān lǐ xiūxi.',
        en: 'He has already showered and is resting in his room.',
        note: 'Experiential 过 inside: 洗 + 过 + 澡.',
      },
      {
        zh: '睡前洗个热水澡特别舒服。',
        pinyin: 'shuì qián xǐ ge rèshuǐ zǎo tèbié shūfu.',
        en: 'A hot shower before bed is especially comfortable.',
        note: 'The object half can still take a modifier: 洗 + 个 + 热水澡.',
      },
    ],
    constraints: [
      '洗澡 has no patient slot: for washing things use plain 洗 (洗头、洗手、洗衣服); *洗澡它、*洗澡衣服 are impossible.',
      'Duration inside the compound (洗了半小时澡) is grammatical, but with longer durations many speakers add 的 (洗了半小时的澡) or switch to verb-copying (洗澡洗了半小时) — all three occur; the bare form is the most casual. Be ready to hear all of them.',
      '*洗澡了 is wrong as a completed action (say 洗了澡); the compound only stays whole in nominal modifiers (洗澡水、洗澡间) or announcements like 我要去洗澡了.',
    ],
    contrasts: [
      {
        word: '洗',
        gloss: 'to wash (plain transitive verb)',
        note: 'Objects attach directly: 洗头、洗手、洗衣服 — no internal object involved.',
      },
      {
        word: '淋浴',
        gloss: 'shower (fixture / the specific act)',
        note: '洗澡 is the everyday word covering both tub and shower; 淋浴 names the shower specifically.',
      },
    ],
  },
  {
    word: '见面',
    pinyin: 'jiànmiàn',
    verb: '见',
    object: '面',
    meaning: 'to meet (with someone); see each other',
    transforms: [
      {
        zh: '我们明天下午跟客户见面。',
        pinyin: 'wǒmen míngtiān xiàwǔ gēn kèhù jiànmiàn.',
        en: 'We are meeting the client tomorrow afternoon.',
        note: 'The partner rides on 跟, never as the object of 见面 itself.',
      },
      {
        zh: '我跟他只见过一次面。',
        pinyin: 'wǒ gēn tā zhǐ jiàn guo yí cì miàn.',
        en: 'I have only met him once.',
        note: '过 + frequency 次 inside: 见 + 过 + 一次 + 面.',
      },
      {
        zh: '下星期我想和你见个面，聊聊那件事。',
        pinyin: 'xià xīngqí wǒ xiǎng hé nǐ jiàn ge miàn, liáoliao nà jiàn shì.',
        en: "Next week I'd like to meet you and talk about that.",
        note: 'Casual instantiated form: 见 + 个 + 面.',
      },
      {
        zh: '他们第一次见面是在大学的中文课上。',
        pinyin: 'tāmen dì yí cì jiànmiàn shì zài dàxué de Zhōngwén kè shang.',
        en: 'They first met in a Chinese class at university.',
        note: 'Counting meetings uses 次: 第一次见面 — *一个见面 is wrong.',
      },
    ],
    constraints: [
      '见面 cannot take a patient object: *见面他 / *见面你 — the partner is introduced with 跟/和: 跟他见面. 见面 is mutual: both parties meet.',
      '了/过 sit inside (见了面、见过几次面); *见面了 is wrong as a past-tense verb form.',
      'Nominal counting is 一次见面 (那是一次难忘的见面), never *一个见面.',
    ],
    contrasts: [
      {
        word: '遇见',
        gloss: 'to run into (transitive, unplanned)',
        note: '遇见 takes a direct object: 昨天在路上遇见了老同学 — an accidental meeting; 见面 is mutual and needs 跟/和.',
      },
      {
        word: '见',
        gloss: 'to see / visit (plain transitive verb)',
        note: 'Plain 见 takes the person directly: 我想见你; doctors, officials: 去见老师.',
      },
    ],
  },
  {
    word: '跳舞',
    pinyin: 'tiàowǔ',
    verb: '跳',
    object: '舞',
    meaning: 'to dance',
    transforms: [
      {
        zh: '昨天晚会上我们跳了一会儿舞。',
        pinyin: 'zuótiān wǎnhuì shang wǒmen tiào le yíhuìr wǔ.',
        en: 'We danced for a while at the party last night.',
        note: 'Duration 一会儿 between the halves: 跳 + 一会儿 + 舞.',
      },
      {
        zh: '来，你给我们跳个舞吧！',
        pinyin: 'lái, nǐ gěi wǒmen tiào ge wǔ ba!',
        en: 'Come on — dance for us!',
        note: 'Casual instantiated form 跳个舞; beneficiaries ride on 给.',
      },
      {
        zh: '他小时候学过跳舞，跳得还不错。',
        pinyin: 'tā xiǎoshíhou xué guo tiàowǔ, tiào de hái búcuò.',
        en: 'He learned dancing as a child and dances quite well.',
        note: '过 after a preceding verb (学过) keeps the compound whole; degree comments use verb-copying: 跳得还不错.',
      },
      {
        zh: '她跳了半天的舞，累坏了。',
        pinyin: 'tā tiào le bàntiān de wǔ, lèi huài le.',
        en: 'She danced for ages and got exhausted.',
        note: 'With longer durations the 的-form (跳了半天的舞) is the smooth default.',
      },
    ],
    constraints: [
      'No patient object: dance styles attach to plain 跳 (跳芭蕾、跳街舞), never *跳舞芭蕾.',
      'Degree comments do not fit between the halves: use verb-copying 跳舞跳得很好, or topicalize the object half: 他舞跳得好.',
      '*跳舞了 is wrong as a completed action (跳了舞 / 跳了一会儿舞); sentence-final 了 is fine for announcements (我们要跳舞了).',
    ],
    contrasts: [
      {
        word: '舞蹈',
        gloss: 'dance as an art (noun)',
        note: '学习舞蹈、舞蹈课 use the noun; 跳舞 is the everyday verb.',
      },
      {
        word: '街舞',
        gloss: 'street dance (style noun)',
        note: 'Styles compound with plain 跳: 跳街舞、跳民族舞.',
      },
    ],
  },
  {
    word: '睡觉',
    pinyin: 'shuìjiào',
    verb: '睡',
    object: '觉',
    meaning: 'to sleep',
    transforms: [
      {
        zh: '今天中午我睡了一觉，精神好多了。',
        pinyin: 'jīntiān zhōngwǔ wǒ shuì le yí jiào, jīngshen hǎo duō le.',
        en: 'I took a nap at noon and feel much better.',
        note: '一觉 is the idiomatic dynamic classifier for a sleep: 睡 + 一觉.',
      },
      {
        zh: '昨天晚上太吵了，我没睡好觉。',
        pinyin: 'zuótiān wǎnshang tài chǎo le, wǒ méi shuì hǎo jiào.',
        en: 'It was too noisy last night — I did not sleep well.',
        note: 'Potential-style complement between the halves: 没睡好觉.',
      },
      {
        zh: '忙了一个星期，周末好好睡个觉吧。',
        pinyin: 'máng le yí ge xīngqī, zhōumò hǎohǎo shuì ge jiào ba.',
        en: "You've worked all week — get a good sleep this weekend.",
        note: '睡个好觉 / 睡个觉: measure 个 inside the compound.',
      },
      {
        zh: '昨天晚上我只睡了五个小时觉。',
        pinyin: 'zuótiān wǎnshang wǒ zhǐ shuì le wǔ ge xiǎoshí jiào.',
        en: 'Last night I only slept five hours.',
        note: 'Duration between the halves is textbook-standard; 睡了五个小时的觉 and verb-copy 睡觉睡了五个小时 are equally natural in speech.',
      },
    ],
    constraints: [
      'Aspect placement changes meaning: 了 inside (睡了觉) marks completed action; sentence-final 了 after a modal (我要睡觉了、别睡觉了) marks a new/imminent state — both are correct, in different jobs.',
      '睡个好觉 and 一觉 (睡了一觉) are the idiomatic measure forms; *睡一个觉 is odd — 一觉 is a fixed classifier, not a free measure.',
      'The noun is 睡眠 (睡眠质量、睡眠时间), never *你的睡觉; attributive compounds stay whole (睡衣 relates but is its own word).',
    ],
    contrasts: [
      {
        word: '睡眠',
        gloss: 'sleep (formal/scientific noun)',
        note: '睡眠质量、睡眠不足 — written register; everyday verbs are 睡觉 / 睡.',
      },
      {
        word: '睡着',
        gloss: 'to fall asleep (resultative)',
        note: '睡着了 = has fallen asleep; 睡觉 names the general activity.',
      },
    ],
  },
  {
    word: '起床',
    pinyin: 'qǐchuáng',
    verb: '起',
    object: '床',
    meaning: 'to get up (from bed)',
    transforms: [
      {
        zh: '我每天早上七点起床。',
        pinyin: 'wǒ měitiān zǎoshang qī diǎn qǐchuáng.',
        en: 'I get up at seven every morning.',
        note: 'Times go in front of the whole compound.',
      },
      {
        zh: '他起了床就刷牙、洗脸。',
        pinyin: 'tā qǐ le chuáng jiù shuāyá, xǐliǎn.',
        en: 'As soon as he gets up he brushes his teeth and washes his face.',
        note: '了 inside in a subordinate time clause: 起 + 了 + 床.',
      },
      {
        zh: '周末不上班，可以晚点儿起床。',
        pinyin: 'zhōumò bú shàngbān, kěyǐ wǎn diǎnr qǐchuáng.',
        en: "No work on weekends, so we can get up a bit later.",
        note: 'Negation 不 precedes the whole compound; 点儿 modifies inside the fronted verb phrase.',
      },
    ],
    constraints: [
      'Degree/result comments go on the bare verb half, not inside the compound: 起得早、起晚了 (or verb-copy 起床起晚了); *起床得很早 and *起了个晚床 are impossible.',
      'Internal measure words are not standard (careful writing avoids 起个床 — it survives only in casual speech); *起了一个床 is out.',
      '过 rarely fits (起过床 sounds odd — one gets up daily, not experientially); aspect 了 works in time clauses (起了床就……).',
    ],
    contrasts: [
      {
        word: '起来',
        gloss: 'to get up (directional complement)',
        note: '起来 attaches to other verbs (坐起来、站起来) or stands alone (他起来了); 起床 specifically names leaving the bed.',
      },
      {
        word: '睡懒觉',
        gloss: 'to sleep in (also separable)',
        note: '周末睡了个懒觉 — the same V+O grammar with object 懒觉.',
      },
    ],
  },
  {
    word: '吃饭',
    pinyin: 'chīfàn',
    verb: '吃',
    object: '饭',
    meaning: 'to eat (a meal); have a meal',
    transforms: [
      {
        zh: '吃完饭再说吧。',
        pinyin: 'chī wán fàn zài shuō ba.',
        en: "Let's talk after finishing the meal.",
        note: 'Resultative 完 between the halves in a time clause.',
      },
      {
        zh: '我们在那家餐厅吃过几次饭。',
        pinyin: 'wǒmen zài nà jiā cāntīng chī guo jǐ cì fàn.',
        en: 'We have eaten at that restaurant several times.',
        note: '过 + frequency 次 inside.',
      },
      {
        zh: '他还没吃饭呢。',
        pinyin: 'tā hái méi chī fàn ne.',
        en: 'He has not eaten yet.',
        note: 'Negation 没 precedes the whole compound.',
      },
      {
        zh: '请你吃了饭再走。',
        pinyin: 'qǐng nǐ chī le fàn zài zǒu.',
        en: 'Please eat before you leave.',
        note: 'Aspect 了 inside a subordinate clause — the classic split.',
      },
    ],
    constraints: [
      'No patient: for eating specific food use plain 吃 (吃面条、吃饺子); 吃饭 means having a meal (or, in 靠打工吃饭, making a living).',
      '吃饭了！ (meal ready / let us eat) is a change-of-state announcement, not a past tense — position of 了 matters.',
      'Duration between halves (吃了两小时饭) is grammatical but stiff; reworded forms 吃了两个小时的饭 or 吃饭吃了两小时 are smoother with longer durations.',
    ],
    contrasts: [
      {
        word: '吃',
        gloss: 'to eat (plain transitive verb)',
        note: 'The patient attaches directly: 吃苹果、吃面条 — no internal object.',
      },
      {
        word: '用餐',
        gloss: 'to have a meal (formal)',
        note: '用餐 appears in notices and formal speech; everyday talk uses 吃饭.',
      },
    ],
  },
  {
    word: '上课',
    pinyin: 'shàngkè',
    verb: '上',
    object: '课',
    meaning: 'to attend / conduct class',
    transforms: [
      {
        zh: '今天上午我们上了两节课。',
        pinyin: 'jīntiān shàngwǔ wǒmen shàng le liǎng jié kè.',
        en: 'This morning we had two classes.',
        note: 'Class-measure 节 between the halves: 上 + 两节 + 课.',
      },
      {
        zh: '上完课我去图书馆还书。',
        pinyin: 'shàng wán kè wǒ qù túshūguǎn huán shū.',
        en: 'After class I am going to the library to return books.',
        note: 'Resultative 完 inside.',
      },
      {
        zh: '这学期我只上过两次网课。',
        pinyin: 'zhè xuéqī wǒ zhǐ shàng guo liǎng cì wǎngkè.',
        en: 'This term I have only taken two online classes.',
        note: '过 + 次 inside; 网课 fills the object slot.',
      },
    ],
    constraints: [
      'The class measure is 节 (上了两节课); 个 sounds casual (上个课) and is best kept out of careful writing.',
      '上课了！ is an announcement that class is starting (change of state); for completed action 了 goes inside (上了课). *上课了 as a past-tense verb form is wrong.',
      'Both teacher and students can 上课; the teaching side alone is 讲课, and courses as things are the noun 课/课程.',
    ],
    contrasts: [
      {
        word: '讲课',
        gloss: 'to deliver a lesson (teacher side)',
        note: '老师说“讲课”，学生说“上课” — both split: 讲过课、上过课.',
      },
      {
        word: '课程',
        gloss: 'course, curriculum (noun)',
        note: '课程 names the thing; 课 counts with 节.',
      },
    ],
  },
  {
    word: '下课',
    pinyin: 'xiàkè',
    verb: '下',
    object: '课',
    meaning: 'class is dismissed; finish class',
    transforms: [
      {
        zh: '下课了，同学们都去操场了。',
        pinyin: 'xiàkè le, tóngxuémen dōu qù cāochǎng le.',
        en: "Class is over — the students have all gone to the playground.",
        note: 'Sentence-final 了 announces the new state.',
      },
      {
        zh: '下课以后我去问老师一个问题。',
        pinyin: 'xiàkè yǐhòu wǒ qù wèn lǎoshī yí ge wèntí.',
        en: 'After class I will go ask the teacher a question.',
        note: 'Whole compound as a time word: 下课以后.',
      },
      {
        zh: '下了课我们直接去食堂吧。',
        pinyin: 'xià le kè wǒmen zhíjiē qù shítáng ba.',
        en: "Let's go straight to the canteen once class ends.",
        note: '了 inside in a subordinate time clause: 下 + 了 + 课.',
      },
    ],
    constraints: [
      '下课 is punctual: duration and measure phrases cannot fit inside (*下了三节课 is wrong — you count 课 with 节 for 上课, not for the dismissal).',
      '下课了！ announces the transition; 下了课 marks the completed event inside a time clause — both are real, with different jobs.',
    ],
    contrasts: [
      {
        word: '上课',
        gloss: 'to attend/conduct class (the opposite)',
        note: '上课 can take internal measures (上两节课); 下课 cannot.',
      },
      {
        word: '放学',
        gloss: 'school lets out (whole school)',
        note: '放学 refers to the school dismissing everyone; 下课 ends one period.',
      },
    ],
  },
  {
    word: '毕业',
    pinyin: 'bìyè',
    verb: '毕',
    object: '业',
    meaning: 'to graduate',
    transforms: [
      {
        zh: '我哥哥2018年大学毕业了。',
        pinyin: 'wǒ gēge èr líng yī bā nián dàxué bìyè le.',
        en: 'My older brother graduated from university in 2018.',
        note: 'The school goes in front with 从 (or 毕业于 in writing); 毕业 keeps whole here.',
      },
      {
        zh: '他从北京大学毕业以后就去了上海。',
        pinyin: 'tā cóng Běijīng Dàxué bìyè yǐhòu jiù qù le Shànghǎi.',
        en: 'He went to Shanghai after graduating from Peking University.',
        note: '从……毕业 introduces the school with 从.',
      },
      {
        zh: '我明年六月毕业，想先找工作。',
        pinyin: 'wǒ míngnián liùyuè bìyè, xiǎng xiān zhǎo gōngzuò.',
        en: 'I graduate next June and want to find a job first.',
        note: 'Whole compound as the main verb.',
      },
      {
        zh: '毕业三年了，我还常常想起学校的食堂。',
        pinyin: 'bìyè sān nián le, wǒ hái chángcháng xiǎngqǐ xuéxiào de shítáng.',
        en: "It's been three years since graduating and I still often miss the school canteen.",
        note: 'Duration after the whole compound: 毕业三年了.',
      },
    ],
    constraints: [
      'The school is not an object: 从……毕业, or formal written 毕业于…… (2015年毕业于清华大学). *毕业那个大学 is impossible.',
      'No internal measures: *毕了一个业、*毕过两次业 are wrong — graduation is normally a one-time event, so 过 is odd and instance-counting is not done inside the word.',
      '毕业了 is a change-of-state statement (he has now graduated); 毕了业 survives colloquially in time clauses (毕了业就工作) but 毕业以后 is the safe standard.',
    ],
    contrasts: [
      {
        word: '毕业于',
        gloss: 'graduated from (formal, written)',
        note: '2015年毕业于清华大学 — the school follows 于, never as the object of 毕业.',
      },
      {
        word: '退学',
        gloss: 'to drop out (opposite direction)',
        note: '入学 / 退学 / 毕业 line up along the school timeline.',
      },
    ],
  },
  {
    word: '请假',
    pinyin: 'qǐngjià',
    verb: '请',
    object: '假',
    meaning: 'to ask for leave',
    transforms: [
      {
        zh: '我明天想请假，去看医生。',
        pinyin: 'wǒ míngtiān xiǎng qǐngjià, qù kàn yīshēng.',
        en: 'I want to ask for leave tomorrow to see a doctor.',
        note: 'Whole compound after a modal.',
      },
      {
        zh: '他这个月请了两次假。',
        pinyin: 'tā zhège yuè qǐng le liǎng cì jià.',
        en: 'He has asked for leave twice this month.',
        note: '了 + frequency 次 inside: 请 + 了 + 两次 + 假.',
      },
      {
        zh: '我得先跟王老师请个假。',
        pinyin: 'wǒ děi xiān gēn Wáng lǎoshī qǐng ge jià.',
        en: 'I have to ask teacher Wang for leave first.',
        note: 'The approver rides on 跟; casual measure 个 inside.',
      },
      {
        zh: '老师，我想请三天假，家里有事。',
        pinyin: 'lǎoshī, wǒ xiǎng qǐng sān tiān jià, jiā lǐ yǒu shì.',
        en: 'Teacher, I would like three days of leave — something came up at home.',
        note: 'Leave-days fill the object slot: 请 + 三天 + 假.',
      },
    ],
    constraints: [
      'The approver rides on 跟/向: 跟老师请假 / 向经理请假 — *请假老师 is impossible.',
      '了/过 and quantities sit inside: 请了两次假、请过好几次假、请三天假; *请假了 as a perfective is wrong.',
      'Mind the character 假: jià here (holiday/leave) vs 假 jiǎ (fake) — same spelling in toneless pinyin, different words.',
    ],
    contrasts: [
      {
        word: '休假',
        gloss: 'to be on leave/holiday',
        note: '请假 is the request; 休假 is the state of taking it (他在休假).',
      },
      {
        word: '病假',
        gloss: 'sick leave (noun object)',
        note: '请病假 / 请事假 — the leave type fills the object slot after 请.',
      },
    ],
  },
  {
    word: '聊天',
    pinyin: 'liáotiān',
    verb: '聊',
    object: '天',
    meaning: 'to chat',
    transforms: [
      {
        zh: '有空咱们聊聊天吧。',
        pinyin: 'yǒu kòng zánmen liáo liáo tiān ba.',
        en: "Let's have a chat when you are free.",
        note: 'VV reduplication of the verb half: 聊 + 聊 + 天.',
      },
      {
        zh: '我们聊了一会儿天就回家了。',
        pinyin: 'wǒmen liáo le yíhuìr tiān jiù huíjiā le.',
        en: 'We chatted for a while and then went home.',
        note: 'Short durations fit inside: 聊 + 一会儿 + 天.',
      },
      {
        zh: '我常跟网友聊天。',
        pinyin: 'wǒ cháng gēn wǎngyǒu liáotiān.',
        en: 'I often chat with online friends.',
        note: 'The partner rides on 跟; whole compound as main verb.',
      },
      {
        zh: '聊完天，她心情好多了。',
        pinyin: 'liáo wán tiān, tā xīnqíng hǎo duō le.',
        en: 'After chatting she felt much better.',
        note: 'Resultative 完 inside.',
      },
    ],
    constraints: [
      'No patient object: *聊天他 — the partner goes with 跟/和: 跟他聊天.',
      'Long durations avoid the bare split: 聊了三个小时天 is awkward (天天 reads as "every day"). Prefer 聊了三个小时的天 or verb-copying 聊天聊了三个小时; short durations (聊了一会儿天) are fine.',
      '了/完 go inside (聊了天、聊完天); *聊天了 is wrong as a completed action.',
    ],
    contrasts: [
      {
        word: '谈话',
        gloss: 'formal conversation (also separable)',
        note: '领导跟他谈过一次话 — formal register; 聊天 is casual chat.',
      },
      {
        word: '谈',
        gloss: 'to discuss (plain transitive verb)',
        note: 'The topic attaches directly: 谈这个问题.',
      },
    ],
  },
  {
    word: '唱歌',
    pinyin: 'chànggē',
    verb: '唱',
    object: '歌',
    meaning: 'to sing',
    transforms: [
      {
        zh: '来，给大家唱首歌吧！',
        pinyin: 'lái, gěi dàjiā chàng shǒu gē ba!',
        en: 'Come on — sing us a song!',
        note: 'Song-measure 首 inside; beneficiaries ride on 给.',
      },
      {
        zh: '他在婚礼上给朋友们唱了两首歌。',
        pinyin: 'tā zài hūnlǐ shang gěi péngyoumen chàng le liǎng shǒu gē.',
        en: 'He sang two songs for his friends at the wedding.',
        note: '了 + 两首 + 歌 inside.',
      },
      {
        zh: '我们一起唱过歌、跳过舞。',
        pinyin: 'wǒmen yìqǐ chàng guo gē, tiào guo wǔ.',
        en: 'We have sung and danced together before.',
        note: 'Parallel experiential 过 inside both compounds.',
      },
      {
        zh: '他唱歌唱得特别好。',
        pinyin: 'tā chànggē chàng de tèbié hǎo.',
        en: 'He sings really well.',
        note: 'Degree comments use verb-copying: 唱歌 + 唱得……',
      },
    ],
    constraints: [
      'Degree/result complements do not sit between the halves for singing quality: say 唱歌唱得好 or topicalize the object (他歌唱得好), never *唱得好歌.',
      'Song titles/styles are objects of plain 唱: 唱《茉莉花》、唱美声; *唱歌《茉莉花》 is impossible.',
      'Duration with 的 is the smooth default for long stretches: 唱了两个小时的歌; 唱了两个小时歌 also occurs.',
    ],
    contrasts: [
      {
        word: '演唱',
        gloss: 'to sing/perform (formal)',
        note: '演唱会、演唱嘉宾 — performance register; everyday singing is 唱歌.',
      },
      {
        word: '唱',
        gloss: 'to sing (plain transitive verb)',
        note: 'The song attaches directly: 唱国歌、唱这首老歌.',
      },
    ],
  },
  {
    word: '拍照',
    pinyin: 'pāizhào',
    verb: '拍',
    object: '照',
    meaning: 'to take a photo',
    transforms: [
      {
        zh: '能不能帮我们拍张照？',
        pinyin: 'néng bù néng bāng wǒmen pāi zhāng zhào?',
        en: 'Could you take a photo of us?',
        note: 'Measure 张 inside: 拍 + 张 + 照.',
      },
      {
        zh: '游客们纷纷拿出手机拍照。',
        pinyin: 'yóukèmen fēnfēn ná chū shǒujī pāizhào.',
        en: 'The tourists all pulled out their phones to take photos.',
        note: 'Whole compound as the main verb.',
      },
      {
        zh: '帮我在这个牌子前拍个照，好吗？',
        pinyin: 'bāng wǒ zài zhège páizi qián pāi ge zhào, hǎo ma?',
        en: 'Take a photo of me in front of this sign, okay?',
        note: 'Casual measure 个 inside; the helper rides on 帮.',
      },
    ],
    constraints: [
      'The person photographed rides on 给/帮: 给我们拍照; *拍照我们 is impossible.',
      'Counting photos normally switches to the noun 照片 with 张: 拍了两张照片; 拍了两张照 is casual — 照 alone as a counted noun is marginal in careful writing.',
      '*拍照了 is wrong as a completed action (拍了照); topicalized object questions are fine: 照片拍完了吗？',
    ],
    contrasts: [
      {
        word: '照片',
        gloss: 'photo (countable noun)',
        note: 'Counting and formality prefer 照片: 两张照片、洗照片.',
      },
      {
        word: '照相',
        gloss: 'to take photos (same meaning, also separable)',
        note: '照个相 — an equally common verb, slightly more old-fashioned/photographic.',
      },
    ],
  },
  {
    word: '游泳',
    pinyin: 'yóuyǒng',
    verb: '游',
    object: '泳',
    meaning: 'to swim',
    transforms: [
      {
        zh: '你在海里游过泳吗？',
        pinyin: 'nǐ zài hǎi lǐ yóu guo yǒng ma?',
        en: 'Have you ever swum in the sea?',
        note: 'Experiential 过 inside: 游 + 过 + 泳.',
      },
      {
        zh: '天太热了，咱们去游个泳吧！',
        pinyin: 'tiān tài rè le, zánmen qù yóu ge yǒng ba!',
        en: "It's so hot — let's go for a swim!",
        note: 'Casual instantiated form 游个泳 (colloquial register).',
      },
      {
        zh: '昨天下午我们去游泳，游了两个小时。',
        pinyin: 'zuótiān xiàwǔ wǒmen qù yóuyǒng, yóu le liǎng ge xiǎoshí.',
        en: 'We went swimming yesterday afternoon and swam for two hours.',
        note: 'Honest rewording: for hour-long durations verb-copying (or 游了两个小时的泳) is smoother than squeezing the duration inside.',
      },
    ],
    constraints: [
      'Nominal modifiers keep the compound whole: 游泳池、游泳课、游泳帽 are compounds, never split (*游个泳 in careful writing; no *游个泳池).',
      'No patient: goals and distances go with plain 游 (游到对岸、游了五百米) or verb-copying (游泳游了两个小时).',
      'Duration inside (游了一个小时泳) is attested; longer durations prefer the 的-form or verb-copying — a naturalness gradient, not a rule.',
    ],
    contrasts: [
      {
        word: '游',
        gloss: 'to swim (plain verb)',
        note: 'Plain 游 takes goals/distances directly: 游到对岸、游了五百米 — no internal object.',
      },
      {
        word: '潜水',
        gloss: 'to dive underwater (different sport)',
        note: '潜水 is its own sport verb, not a synonym of 游泳.',
      },
    ],
  },
  {
    word: '跑步',
    pinyin: 'pǎobù',
    verb: '跑',
    object: '步',
    meaning: 'to run; go running',
    transforms: [
      {
        zh: '我爷爷每天早上在公园跑步。',
        pinyin: 'wǒ yéye měitiān zǎoshang zài gōngyuán pǎobù.',
        en: 'My grandpa runs in the park every morning.',
        note: 'Whole compound with fronted time/place.',
      },
      {
        zh: '他跑完步回家冲了个澡。',
        pinyin: 'tā pǎo wán bù huíjiā chòng le ge zǎo.',
        en: 'After his run he went home and took a shower.',
        note: 'Resultative 完 inside: 跑 + 完 + 步; two separable verbs in one sentence.',
      },
      {
        zh: '昨天我跑步跑得太多，腿今天还疼。',
        pinyin: 'zuótiān wǒ pǎobù pǎo de tài duō, tuǐ jīntiān hái téng.',
        en: 'I overdid my run yesterday — my legs still hurt today.',
        note: 'Degree comments use verb-copying: 跑步 + 跑得太多.',
      },
    ],
    constraints: [
      'Casual modern 跑个步 exists in speech (咱们去跑个步) — careful writing keeps the compound whole or splits with aspect only.',
      'Durations usually move outside: 每天跑步，跑四十分钟 / 每天跑四十分钟 (plain 跑 is a free verb); squeezing the duration between 跑 and 步 (跑四十分钟步) sounds stiff to many speakers — a register note, not a ban.',
      'No patient; degree comments use verb-copying or plain 跑 (跑得快), never *跑步得很慢.',
    ],
    contrasts: [
      {
        word: '散步',
        gloss: 'to take a walk (also separable)',
        note: '散了会儿步 — same V+O grammar, gentler sport.',
      },
      {
        word: '跑',
        gloss: 'to run (plain verb)',
        note: 'Plain 跑 takes distances/goals: 跑五公里、跑到车站.',
      },
    ],
  },
  {
    word: '开会',
    pinyin: 'kāihuì',
    verb: '开',
    object: '会',
    meaning: 'to hold / attend a meeting',
    transforms: [
      {
        zh: '我们每周一上午开一次会。',
        pinyin: 'wǒmen měi xīngqī yī shàngwǔ kāi yí cì huì.',
        en: 'We have a meeting every Monday morning.',
        note: 'Frequency 次 inside: 开 + 一次 + 会.',
      },
      {
        zh: '今天下午我们开了两个小时的会。',
        pinyin: 'jīntiān xiàwǔ wǒmen kāi le liǎng ge xiǎoshí de huì.',
        en: 'This afternoon we were in a meeting for two hours.',
        note: 'Duration with 的 inside — the careful default for long meetings.',
      },
      {
        zh: '开完会我再答复你，好吗？',
        pinyin: 'kāi wán huì wǒ zài dáfù nǐ, hǎo ma?',
        en: 'I will get back to you after the meeting, okay?',
        note: 'Resultative 完 inside a time clause.',
      },
      {
        zh: '明天上午九点开会，别迟到。',
        pinyin: 'míngtiān shàngwǔ jiǔ diǎn kāihuì, bié chídào.',
        en: 'Meeting at nine tomorrow morning — do not be late.',
        note: 'Whole compound with a fronted time; 别 + whole compound.',
      },
    ],
    constraints: [
      'The formal meeting noun is 会/会议: counting and invitations use 个/一 (开个短会、一个会议); subject matter goes in front (开一个关于安全的会).',
      '开了两小时会 without 的 is attested, but 开了两个小时的会 is the safer default — register honesty.',
      'Quality comments topicalize the object or verb-copy: 这个会开得太长了 / 开会开得很顺 — complements do not glue to the end of the whole compound (*开会得很顺).',
    ],
    contrasts: [
      {
        word: '会议',
        gloss: 'meeting (noun)',
        note: 'Counting and formality: 一个会议、参加会议、会议记录; 开会 is the action of holding/attending.',
      },
      {
        word: '开',
        gloss: 'to open/drive/operate (plain verb)',
        note: '开 collocates freely with other objects (开车、开门) — the compound 开会 locks 会 as its object.',
      },
    ],
  },
  {
    word: '打电话',
    pinyin: 'dǎ diànhuà',
    verb: '打',
    object: '电话',
    meaning: 'to make a phone call',
    transforms: [
      {
        zh: '到了以后给我打个电话，报个平安。',
        pinyin: 'dào le yǐhòu gěi wǒ dǎ ge diànhuà, bào ge píng\u0027ān.',
        en: 'Give me a call once you arrive, to let me know you are safe.',
        note: 'The callee rides on 给; casual measure 个 inside.',
      },
      {
        zh: '我昨天给他打了三次电话，他都没接。',
        pinyin: 'wǒ zuótiān gěi tā dǎ le sān cì diànhuà, tā dōu méi jiē.',
        en: 'I called him three times yesterday; he did not pick up.',
        note: '了 + frequency 次 inside: 打 + 了 + 三次 + 电话.',
      },
      {
        zh: '他现在在开会，不方便打电话。',
        pinyin: 'tā xiànzài zài kāihuì, bù fāngbiàn dǎ diànhuà.',
        en: 'He is in a meeting right now — not convenient to call.',
        note: 'Negation 不 before the whole compound.',
      },
      {
        zh: '我们打了半个小时电话，聊了好久。',
        pinyin: 'wǒmen dǎ le bàn ge xiǎoshí diànhuà, liáo le hǎojiǔ.',
        en: 'We were on the phone for half an hour, chatting for ages.',
        note: '打了半个小时电话 occurs; 打了半个小时的电话 is equally common — the 的-form is the safer default for long calls.',
      },
    ],
    constraints: [
      'The callee is never the object: 给他打电话 / 打电话给他; *打电话他 is impossible — the object slot is occupied by 电话.',
      '了/过/quantities sit inside: 打了个电话、打了三次电话、打过电话; *打电话了 is wrong as a perfective (announcement 要打电话了 is fine).',
      'Attributive use keeps the compound whole: 打电话的时候、打电话的人.',
    ],
    contrasts: [
      {
        word: '接电话',
        gloss: 'to answer the phone',
        note: '接 takes 电话 as a direct object — the verb swaps, the noun stays.',
      },
      {
        word: '挂电话',
        gloss: 'to hang up',
        note: '挂 also takes 电话 directly: 别挂电话.',
      },
      {
        word: '电话',
        gloss: 'telephone; phone call (noun)',
        note: '电话号码、家里的电话 — the noun collocates freely outside the verb pattern.',
      },
    ],
  },
  {
    word: '结婚',
    pinyin: 'jiéhūn',
    verb: '结',
    object: '婚',
    meaning: 'to get married',
    transforms: [
      {
        zh: '他跟一个德国人结了婚，现在住在柏林。',
        pinyin: 'tā gēn yí ge Déguórén jié le hūn, xiànzài zhù zài Bólín.',
        en: 'He married a German and now lives in Berlin.',
        note: 'The spouse rides on 跟; 了 inside the compound.',
      },
      {
        zh: '她结过两次婚，现在一个人生活。',
        pinyin: 'tā jié guo liǎng cì hūn, xiànzài yí ge rén shēnghuó.',
        en: 'She has been married twice and now lives alone.',
        note: '过 + 次 inside: 结 + 过 + 两次 + 婚.',
      },
      {
        zh: '他们打算明年春天结婚。',
        pinyin: 'tāmen dǎsuàn míngnián chūntiān jiéhūn.',
        en: 'They plan to get married next spring.',
        note: 'Whole compound after 打算.',
      },
    ],
    constraints: [
      'The spouse is never an object: 跟/和 + person + 结婚 (跟她结婚); *结婚她 is impossible.',
      'Counting marriages uses 次 with 过 (结过两次婚); *结了两个婚 is wrong — 婚 is an abstract object, not countable with 个. Casual 结个婚 exists but is nonstandard.',
      '他结婚了 states the new status (change of state); 结了婚 appears inside time clauses (结了婚以后……).',
    ],
    contrasts: [
      {
        word: '婚礼',
        gloss: 'wedding ceremony (noun)',
        note: '婚礼 is the event you attend; 结婚 is the legal/relationship change.',
      },
      {
        word: '离婚',
        gloss: 'to divorce (also separable)',
        note: '离过一次婚 — the same V+O grammar.',
      },
      {
        word: '订婚',
        gloss: 'to get engaged (also separable)',
        note: '订了婚 — engagement precedes 结婚 on the timeline.',
      },
    ],
  },
  {
    word: '生气',
    pinyin: 'shēngqì',
    verb: '生',
    object: '气',
    meaning: 'to get angry',
    transforms: [
      {
        zh: '妈妈有点儿生气，因为弟弟没写完作业。',
        pinyin: 'māma yǒudiǎnr shēngqì, yīnwèi dìdi méi xiě wán zuòyè.',
        en: 'Mum is a bit angry because little brother did not finish his homework.',
        note: 'Whole compound with a degree adverb in front.',
      },
      {
        zh: '你别生他的气了，事情已经过去了。',
        pinyin: 'nǐ bié shēng tā de qì le, shìqing yǐjīng guòqù le.',
        en: 'Stop being angry at him — it is all in the past now.',
        note: 'Possessors go inside: 生 + 他的 + 气.',
      },
      {
        zh: '老板批评了他一顿，他生了一肚子气。',
        pinyin: 'lǎobǎn pīpíng le tā yí dùn, tā shēng le yí dùzi qì.',
        en: 'The boss criticized him, and he was fuming (a bellyful of anger).',
        note: 'Idiomatic measure 一肚子 inside: 生 + 一肚子 + 气.',
      },
      {
        zh: '你到底在生谁的气？',
        pinyin: 'nǐ dàodǐ zài shēng shéi de qì?',
        en: 'Who exactly are you angry with?',
        note: 'Question phrases slot inside: 在生谁的气.',
      },
    ],
    constraints: [
      'The target of the anger rides on 对/跟: 别对他生气 — *生气他 is impossible; possessors/questions go inside (生他的气、生什么气).',
      'Plain measure words do not fit (*生了一个气); the idiomatic quantity is 一肚子气.',
      'With 别 the compound stays whole (别生气 / 别生他的气); *别生了气 is out. 别生气了 uses sentence-final 了 for the change of state.',
    ],
    contrasts: [
      {
        word: '发脾气',
        gloss: 'to lose one\u2019s temper (also separable)',
        note: '发过几次脾气 — an outburst; 生气 can simmer quietly.',
      },
      {
        word: '愤怒',
        gloss: 'angry (formal adjective)',
        note: '愤怒 is written/formal (愤怒的人群); everyday speech uses 生气.',
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// Dataset 2 — comparison / perspective grammar patterns
// ---------------------------------------------------------------------------

export const GRAMMAR_PATTERNS: GrammarPatternInfo[] = [
  {
    id: 'G-geng',
    pattern: '更 + adj / verb',
    category: 'comparison',
    structure: '[subject] + 更 + [adj / degree-taking verb] (+ 了)',
    meaning: 'even more; all the more (marks a higher degree, usually against an implicit or stated comparison)',
    pinyin: 'gèng …',
    examples: [
      {
        zh: '吃了药以后，他觉得更舒服了。',
        pinyin: 'chī le yào yǐhòu, tā juéde gèng shūfu le.',
        en: 'After taking the medicine he felt even more comfortable.',
      },
      {
        zh: '下过雨以后，空气更清新了。',
        pinyin: 'xià guo yǔ yǐhòu, kōngqì gèng qīngxīn le.',
        en: "After the rain the air is even fresher.",
      },
      {
        zh: '这学期他学习更努力了。',
        pinyin: 'zhè xuéqī tā xuéxí gèng nǔlì le.',
        en: 'This term he studies even harder.',
      },
    ],
    nearMisses: [
      {
        wrong: '*更比他高',
        why: '更 never precedes 比 — it sits immediately before the adjective: 他比我更高. If the sentence already has 比, 更 is OPTIONAL emphasis (见 G-bi): 他比我高 already asserts the difference; 他比我更高 adds "even/still".',
      },
      {
        wrong: '*更很好',
        why: '更 does not combine with 很/非常: just 更好 (or 好得多 for a big gap).',
      },
    ],
    related: ['G-bi', 'G-he-xiangbi', 'G-yuelaiyue'],
  },
  {
    id: 'G-dui-laishuo',
    pattern: '对……来说',
    category: 'perspective',
    structure: '对 + [noun phrase] + 来说 + [judgment clause]',
    meaning: 'from the perspective of…; as far as … is concerned',
    pinyin: 'duì … táishuō',
    examples: [
      {
        zh: '对我来说，学汉字最难。',
        pinyin: 'duì wǒ táishuō, xué Hànzì zuì nán.',
        en: 'For me, learning characters is the hardest part.',
      },
      {
        zh: '对孩子来说，玩儿比学习更有意思。',
        pinyin: 'duì háizi táishuō, wánr bǐ xuéxí gèng yǒu yìsi.',
        en: 'For kids, playing is more fun than studying.',
      },
      {
        zh: '对现在的年轻人来说，手机几乎就是生活的一部分。',
        pinyin: 'duì xiànzài de niánqīngrén táishuō, shǒujī jīhū jiù shì shēnghuó de yí bùfen.',
        en: 'For young people today, the phone is practically part of life itself.',
      },
    ],
    nearMisses: [
      {
        wrong: '*对我来说很感兴趣……',
        why: 'Stacking two 对-frames: 感兴趣 needs its own 对 (我对……感兴趣); 对……来说 frames a judgment. Pick one: 对我来说，学汉语很有意思 OR 我对学汉语很感兴趣.',
      },
      {
        wrong: '*对我，汉字最难',
        why: 'The frame needs 来说 (对我来说) — dropping it is a real learner error.',
      },
      {
        wrong: '对我来说学汉字最难（无逗号）',
        why: 'Not an error — register note: in writing, keep the comma after 来说 for clarity; in casual typing it is often omitted.',
      },
    ],
    related: ['G-dui-you-bangzhu', 'G-dui-ganxingqu', 'G-geng'],
  },
  {
    id: 'G-dui-you-bangzhu',
    pattern: '对……(很)有帮助',
    category: 'structure',
    structure: '[source] + 对 + [beneficiary/topic] + (很/非常) + 有 + (大) + 帮助',
    meaning: 'to be (very) helpful for/to …',
    pinyin: 'duì … yǒu bāngzhù',
    examples: [
      {
        zh: '这本词典对学中文的学生很有帮助。',
        pinyin: 'zhè běn cídiǎn duì xué Zhōngwén de xuésheng hěn yǒu bāngzhù.',
        en: 'This dictionary is a real help to students learning Chinese.',
      },
      {
        zh: '老师的建议对我们的项目很有帮助。',
        pinyin: 'lǎoshī de jiànyì duì wǒmen de xiàngmù hěn yǒu bāngzhù.',
        en: "The teacher's advice helped our project a lot.",
      },
      {
        zh: '每天听播客对提高听力很有帮助。',
        pinyin: 'měitiān tīng bōkè duì tígāo tīnglì hěn yǒu bāngzhù.',
        en: 'Listening to podcasts every day really helps improve listening.',
      },
    ],
    nearMisses: [
      {
        wrong: '*这本书对我很帮助',
        why: '帮助 here is a noun in a 有-predicate: 有帮助, with 很 before 有. 很帮助 would be the transitive verb 帮助 — a different construction.',
      },
      {
        wrong: '*这本书对我很大帮助',
        why: 'The predicate needs 有 (对我有很大帮助) or turn it nominal (对我的帮助很大).',
      },
      {
        wrong: '*对学习有帮助发音',
        why: 'Word order: the verb phrase after 对 must be complete before 有帮助 — 对练习发音有帮助.',
      },
    ],
    related: ['G-dui-laishuo', 'G-dui-ganxingqu', 'G-dui-you-yingxiang'],
  },
  {
    id: 'G-dui-ganxingqu',
    pattern: '对……感兴趣',
    category: 'structure',
    structure: '[experiencer] + 对 + [topic] + (很/非常/特别) + 感兴趣',
    meaning: 'to be interested in … (the experiencer is the subject; the topic rides on 对)',
    pinyin: 'duì … gǎnxìngqù',
    examples: [
      {
        zh: '我对中国历史很感兴趣。',
        pinyin: 'wǒ duì Zhōngguó lìshǐ hěn gǎnxìngqù.',
        en: 'I am very interested in Chinese history.',
      },
      {
        zh: '弟弟对电脑游戏特别感兴趣。',
        pinyin: 'dìdi duì diànnǎo yóuxì tèbié gǎnxìngqù.',
        en: 'My little brother is especially interested in computer games.',
      },
      {
        zh: '你对人工智能这门课感兴趣吗？',
        pinyin: 'nǐ duì réngōng zhìnéng zhè mén kè gǎnxìngqù ma?',
        en: 'Are you interested in the AI course?',
      },
    ],
    nearMisses: [
      {
        wrong: '*我很感兴趣中国历史',
        why: 'The topic cannot follow 感兴趣 as an object — introduce it with 对: 我对中国历史很感兴趣.',
      },
      {
        wrong: '*他对我感兴趣游泳',
        why: '感兴趣 takes no second object after the person; correct is 他对游泳感兴趣 (or simply 他喜欢游泳).',
      },
      {
        wrong: '我对中国历史感兴趣（无程度词）',
        why: 'Register note: in affirmative statements 感兴趣 normally carries 很/非常/有点儿; the bare form is natural mainly in questions and negation.',
      },
    ],
    related: ['G-dui-laishuo', 'G-dui-you-bangzhu'],
  },
  {
    id: 'G-dui-fuze',
    pattern: '对……负责',
    category: 'structure',
    structure: '[responsible party] + 对 + [person/matter] + 负责',
    meaning: 'to be responsible / answerable for …',
    pinyin: 'duì … fùzé',
    examples: [
      {
        zh: '老师对学生的安全负责。',
        pinyin: 'lǎoshī duì xuésheng de ānquán fùzé.',
        en: 'Teachers are responsible for the students\u2019 safety.',
      },
      {
        zh: '这个部门对售后服务负责。',
        pinyin: 'zhège bùmén duì shòuhòu fúwù fùzé.',
        en: 'This department is responsible for after-sales service.',
      },
      {
        zh: '每个人都要对自己的决定负责。',
        pinyin: 'měi ge rén dōu yào duì zìjǐ de juédìng fùzé.',
        en: 'Everyone has to answer for their own decisions.',
      },
    ],
    nearMisses: [
      {
        wrong: '*他负责对这个项目',
        why: 'The 对-phrase precedes 负责: 他对这个项目负责. (Alternatively 负责 works as a transitive verb: 他负责这个项目 — also correct.)',
      },
      {
        wrong: '*老师对安全负责学生',
        why: 'The person answerable is the SUBJECT, the matter follows 对: 老师对学生的安全负责.',
      },
      {
        wrong: '他对工作很负责',
        why: 'Not wrong — a sibling construction: 很负责 uses 负责 as an adjective (dutiful). Do not confuse it with 对……负责 (answerable to someone for something).',
      },
    ],
    related: ['G-dui-you-yingxiang', 'G-dui-you-bangzhu'],
  },
  {
    id: 'G-dui-you-yingxiang',
    pattern: '对……有影响',
    category: 'structure',
    structure: '[source] + 对 + [affected party] + 有 + (很大 / 不良 / 深远) + 影响',
    meaning: 'to have an (significant/adverse/far-reaching) influence on …',
    pinyin: 'duì … yǒu yǐngxiǎng',
    examples: [
      {
        zh: '天气对心情有很大的影响。',
        pinyin: 'tiānqì duì xīnqíng yǒu hěn dà de yǐngxiǎng.',
        en: 'The weather has a big influence on mood.',
      },
      {
        zh: '老师的话对他一生都有影响。',
        pinyin: 'lǎoshī de huà duì tā yìshēng dōu yǒu yǐngxiǎng.',
        en: "The teacher's words influenced his whole life.",
      },
      {
        zh: '晚睡对健康的影响很大。',
        pinyin: 'wǎn shuì duì jiànkāng de yǐngxiǎng hěn dà.',
        en: 'Staying up late has a big impact on health.',
      },
    ],
    nearMisses: [
      {
        wrong: '*睡觉对健康影响',
        why: 'The predicate needs 有: 对健康有影响 — or recast with the nominal shape 的影响 + adjective predicate, as in the third example (晚睡对健康的影响很大).',
      },
      {
        wrong: '*这个消息对他有影响了',
        why: 'Do not glue 了 onto 有影响; for realized influence say 对他产生了很大的影响 (产生) or mark time elsewhere.',
      },
      {
        wrong: '*对学习有坏的影响',
        why: 'Collocation: standard attributives are 不良/负面/深远/很大 (有不良影响、有深远的影响); 坏影响 is colloquial at best.',
      },
    ],
    related: ['G-dui-you-bangzhu', 'G-dui-fuze'],
  },
  {
    id: 'G-he-xiangbi',
    pattern: '和/跟/与……相比',
    category: 'comparison',
    structure: '(和/跟/与 + [B] + 相比)，[A] + 更/还 + [adj]',
    meaning: 'compared with …; by comparison with …',
    pinyin: 'gēn/hé/yǔ … xiāngbǐ',
    examples: [
      {
        zh: '跟去年相比，今年的夏天更热了。',
        pinyin: 'gēn qùnián xiāngbǐ, jīnnián de xiàtiān gèng rè le.',
        en: 'Compared with last year, this summer is even hotter.',
      },
      {
        zh: '和汽车相比，骑自行车又便宜又健康。',
        pinyin: 'hé qìchē xiāngbǐ, qí zìxíngchē yòu piányi yòu jiànkāng.',
        en: 'Compared with cars, cycling is both cheaper and healthier.',
      },
      {
        zh: '与传统课堂相比，网课更灵活。',
        pinyin: 'yǔ chuántǒng kètáng xiāngbǐ, wǎngkè gèng línghuó.',
        en: 'Compared with traditional classrooms, online courses are more flexible.',
      },
    ],
    nearMisses: [
      {
        wrong: '*相比北京，上海更大',
        why: '相比 needs 和/跟/与 before the comparand: 和北京相比. (相比之下 as a standalone connective exists in writing, but bare 相比+N is a learner error.)',
      },
      {
        wrong: '*跟我相比，我更高',
        why: 'Order reversed: the comparand follows 相比 and the subject is the comparer — 跟你相比，我更高.',
      },
      {
        wrong: '与……相比（口语）',
        why: 'Register note: 与 is written/formal; 跟 is spoken; 和 is neutral. Same grammar, different dress.',
      },
    ],
    related: ['G-bi', 'G-geng', 'G-yu-butong'],
  },
  {
    id: 'G-bi',
    pattern: '比……(更)……',
    category: 'comparison',
    structure: '[A] + 比 + [B] + (更/还) + [adj/verb] (+ 得多 / 多了 / 一点儿)',
    meaning: 'A is (even) more … than B',
    pinyin: 'A bǐ B (gèng) …',
    examples: [
      {
        zh: '今天比昨天冷多了。',
        pinyin: 'jīntiān bǐ zuótiān lěng duō le.',
        en: 'Today is much colder than yesterday.',
      },
      {
        zh: '他汉语说得比我好。',
        pinyin: 'tā Hànyǔ shuō de bǐ wǒ hǎo.',
        en: 'He speaks Chinese better than I do.',
      },
      {
        zh: '坐高铁去比坐飞机便宜，也更方便。',
        pinyin: 'zuò gāotiě qù bǐ zuò fēijī piányi, yě gèng fāngbiàn.',
        en: 'Taking the high-speed train is cheaper than flying, and more convenient too.',
      },
    ],
    nearMisses: [
      {
        wrong: '*今天比昨天很冷',
        why: 'Degree adverbs 很/非常 cannot directly follow the 比-object; mark the gap with 更/还 or a degree complement (冷多了、冷得多、冷一点儿).',
      },
      {
        wrong: '他不比我高（想表达“他比我矮”）',
        why: 'Negation trap: 不比 only denies the difference — "not taller" (equality still possible). To assert the reverse use the antonym: 他比我矮.',
      },
      {
        wrong: '他比我更高（纠结：对不对？）',
        why: 'Honesty note: 更 is OPTIONAL once 比 is present — 他比我高 is complete; 更 adds "even/still" emphasis or narrows to a particular respect.',
      },
    ],
    related: ['G-geng', 'G-he-xiangbi', 'G-yuelaiyue'],
  },
  {
    id: 'G-yuelaiyue',
    pattern: '越来越……',
    category: 'comparison',
    structure: '[subject] + 越来越 + [graded adjective / degree-taking verb]',
    meaning: 'more and more; increasingly (degree rises over time)',
    pinyin: 'yuèláiyuè …',
    examples: [
      {
        zh: '天气越来越冷了，多穿点儿。',
        pinyin: 'tiānqì yuèláiyuè lěng le, duō chuān diǎnr.',
        en: 'It is getting colder and colder — wear more.',
      },
      {
        zh: '他的中文说得越来越好。',
        pinyin: 'tā de Zhōngwén shuō de yuèláiyuè hǎo.',
        en: 'His Chinese is getting better and better.',
      },
      {
        zh: '城市里的电动车越来越多。',
        pinyin: 'chéngshì lǐ de diàndòngchē yuèláiyuè duō.',
        en: 'There are more and more e-bikes in the cities.',
      },
    ],
    nearMisses: [
      {
        wrong: '*越来越很冷',
        why: '越来越 already expresses rising degree — drop 很: 越来越冷.',
      },
      {
        wrong: '*天越渐渐冷了',
        why: 'Do not blend the two: 越来越冷 (degree keeps climbing) vs 渐渐冷了 (the change unfolds slowly). 渐渐/慢慢 pair with change-of-state verbs (渐渐习惯了、慢慢懂了); 越来越 is the default with graded adjectives.',
      },
      {
        wrong: '*我越来越多地跑步',
        why: '越来越多 modifies noun predicates (车越来越多、问题越来越多); for verb frequency use 更频繁地/次数更多 or restructure (跑步跑得越来越勤).',
      },
    ],
    related: ['G-geng', 'G-bi'],
  },
  {
    id: 'G-yu-butong',
    pattern: '与……不同',
    category: 'comparison',
    structure: '[A] + (与/跟/和) + [B] + 不同 / 不一样',
    meaning: 'A differs from B; not the same as',
    pinyin: 'yǔ/gēn … bùtóng',
    examples: [
      {
        zh: '我的看法跟你不同。',
        pinyin: 'wǒ de kànfǎ gēn nǐ bùtóng.',
        en: 'My view is different from yours.',
      },
      {
        zh: '这次的考试跟上次完全不同。',
        pinyin: 'zhè cì de kǎoshì gēn shàng cì wánquán bùtóng.',
        en: 'This exam is completely different from the last one.',
      },
      {
        zh: '南方人的生活习惯与北方人很不一样。',
        pinyin: 'nánfāngrén de shēnghuó xíguàn yǔ běifāngrén hěn bù yíyàng.',
        en: 'The lifestyle of southerners is very different from northerners\u2019.',
      },
    ],
    nearMisses: [
      {
        wrong: '*我的看法不同你的',
        why: 'The comparand needs 与/跟/和 before it: 我的看法跟你的不同.',
      },
      {
        wrong: '*我不同意你的看法 = 我跟你的看法不同',
        why: 'Word confusion: 不同意 is the verb "to disagree" (我不同意你的看法); 不同 is "be different". Related but not interchangeable.',
      },
    ],
    related: ['G-bi', 'G-he-xiangbi'],
  },
  {
    id: 'G-chule',
    pattern: '除了……(以外)',
    category: 'connector',
    structure: '除了 + [X] + (以外)，(还/也 + [predicate]) ｜ (都/只 + [predicate])',
    meaning: 'besides X (inclusive) / except for X (exclusive) — the scope word in the second clause decides',
    pinyin: 'chúle … (yǐwài)',
    examples: [
      {
        zh: '除了中文，他还会说西班牙语。',
        pinyin: 'chúle Zhōngwén, tā hái huì shuō Xībānyáyǔ.',
        en: 'Besides Chinese, he also speaks Spanish.',
      },
      {
        zh: '除了周六以外，我每天都上班。',
        pinyin: 'chúle zhōuliù yǐwài, wǒ měitiān dōu shàngbān.',
        en: 'Except for Saturdays, I work every day.',
      },
      {
        zh: '除了喝茶，他还喜欢喝咖啡。',
        pinyin: 'chúle hē chá, tā hái xǐhuan hē kāfēi.',
        en: 'Besides tea, he also likes coffee.',
      },
    ],
    nearMisses: [
      {
        wrong: '*除了周末，我很忙',
        why: 'Missing the scope word: inclusive reading needs 还/也 (除了周末，我也要加班); exclusive reading needs 都/只 (除了周末，我每天都很忙).',
      },
      {
        wrong: '*除了周末，我还每天上班（想说“周末除外”）',
        why: '还 forces the inclusive reading ("in addition"); for "except weekends" use 都: 除了周末，我每天都上班.',
      },
    ],
    related: [],
  },
];

// ---------------------------------------------------------------------------
// Dataset 3 — curated grammar chapters (consumed by the curriculum catalogue)
// ---------------------------------------------------------------------------

export function curatedCurriculumChapters(now = Date.now()): CurriculumChapterRow[] {
  return [
    {
      id: 'grammar-sepverbs-01',
      track: 'grammar-structures',
      number: 1,
      title: 'Separable verbs (离合词) I — the hidden verb+object structure',
      objectives: [
        'Recognise 帮忙/洗澡/见面/跳舞/睡觉/打电话 etc. as verb+object structures, not atomic blocks',
        'Insert aspect markers (了/过) and measure phrases between the halves: 帮个忙、见了面、见过一次面、跳了一会儿舞、睡个好觉',
        'Route people correctly with 跟/和/给: 跟他见面、给我打电话 — never *帮忙他、*见面你',
        'Know the honest rewording escapes: verb-copying (跑步跑了四十分钟) and 的-forms for long durations',
      ],
      grammarFocus: ['separable-verbs', 'aspect-particles', 'measure-words', 'verb-copying'],
      plannedLessons: 2,
      words: SEPARABLE_VERBS.map((v) => v.word),
      createdAt: now,
      curated: true,
    },
    {
      id: 'grammar-compare-01',
      track: 'grammar-structures',
      number: 2,
      title: 'Comparison and perspective — 对 family and 更',
      objectives: [
        'Frame judgments with 对……来说 and express benefit/interest/accountability/impact with 对……有帮助、对……感兴趣、对……负责、对……有影响',
        'Compare with 比 + (更) + adjective and 和/跟……相比 without degree-word traps (*比昨天很冷)',
        'Track rising degree with 越来越…… and plain difference with 与……不同',
        'Add and exclude with 除了……(以外) paired with 还/也 vs 都/只',
      ],
      grammarFocus: [
        'G-dui-laishuo',
        'G-dui-you-bangzhu',
        'G-dui-ganxingqu',
        'G-dui-fuze',
        'G-dui-you-yingxiang',
        'G-geng',
        'G-bi',
        'G-he-xiangbi',
        'G-yuelaiyue',
        'G-yu-butong',
        'G-chule',
      ],
      plannedLessons: 2,
      words: ['对', '来说', '更', '比', '相比', '感兴趣', '帮助', '负责', '影响', '不同', '除了'],
      createdAt: now,
      curated: true,
    },
  ];
}

// ---------------------------------------------------------------------------
// Dataset 4 — curated static lessons (the core deliverable)
// ---------------------------------------------------------------------------

/** Full curated static lessons — authored by AGENT-PED, validated by the lesson schema. */
export function buildCuratedLessons(now = Date.now()): LessonRow[] {
  const lesson1: LessonRow = {
    id: 'grammar-sepverbs-01-l1',
    schemaVersion: 1,
    title: 'Separable verbs Ⅰ — the verb+object hiding inside',
    level: 'HSK 2',
    subtitle: '离合词：帮忙 · 洗澡 · 见面 · 跳舞 · 睡觉 · 打电话',
    source: 'offline-curriculum',
    chapterId: 'grammar-sepverbs-01',
    kind: 'curriculum',
    version: 1,
    promptVersion: 1,
    objectives: [
      'See separable verbs (离合词) as verb+object structures rather than single blocks',
      'Insert 了/过 and measure words between the halves: 帮个忙、洗了个澡、见过一次面、跳了一会儿舞',
      'Attach people correctly: 给他打电话、跟你见面 — never *帮忙他、*见面你',
      'Recognise natural rewordings (verb-copying for duration) vs the real traps (*帮忙了 as a past tense)',
    ],
    prerequisites: [
      'Aspect markers 了/过 (吃了、看过)',
      'Measure words 个、次、节、会儿、张',
      'Prepositions 跟/给/和 introducing people (跟他说话、给你东西)',
      'Basic SVO word order',
    ],
    targetVocab: [
      { word: '帮忙', pinyin: 'bāngmáng', meaning: 'to help; do (someone) a favor' },
      { word: '洗澡', pinyin: 'xǐzǎo', meaning: 'to take a bath / shower' },
      { word: '见面', pinyin: 'jiànmiàn', meaning: 'to meet (with someone)' },
      { word: '跳舞', pinyin: 'tiàowǔ', meaning: 'to dance' },
      { word: '睡觉', pinyin: 'shuìjiào', meaning: 'to sleep' },
      { word: '打电话', pinyin: 'dǎ diànhuà', meaning: 'to make a phone call' },
    ],
    grammarRefs: ['separable-verbs', 'aspect-particles', 'measure-words'],
    blocks: [
      {
        type: 'core-intuition',
        id: 'sv1-core',
        title: 'One idea: there is a sentence hiding inside the word',
        body: '帮忙 is not one word — it is a tiny sentence: 帮 "to lend" + 忙 "busyness". 洗澡 = 洗 "wash" + 澡 "bath". 见面 = 见 "see" + 面 "face". Because an object is already INSIDE the compound, aspect markers (了/过), measure words (个、次、节、会儿), durations and result complements all slot BETWEEN the halves: 我帮了他一次忙。That is the whole trick — and also why *帮忙他 and *见面你 are impossible: the object position is already occupied by 忙、面.',
      },
      {
        type: 'word-order-formula',
        id: 'sv1-formula',
        title: 'The separable-verb formula',
        formula: 'V + [了 | 过 | 着 | measure 词 | duration | complement] + O',
        explanation:
          'Particles, measures and complements go INSIDE the compound, right after the verb half: 帮了忙 · 洗过澡 · 睡个好觉 · 洗完澡 · 见了一次面. Never glued to the end as a past tense: *帮忙了、*洗澡了 are wrong when the compound is used as a verb. (Sentence-final 了 is a different animal: 我要睡觉了 marks a new state.)',
      },
      {
        type: 'vocab-cards',
        id: 'sv1-vocab',
        title: 'Target vocabulary',
        items: [
          { word: '帮忙', pinyin: 'bāngmáng', meaning: 'to help; do (someone) a favor' },
          { word: '洗澡', pinyin: 'xǐzǎo', meaning: 'to take a bath / shower' },
          { word: '见面', pinyin: 'jiànmiàn', meaning: 'to meet (with someone)' },
          { word: '跳舞', pinyin: 'tiàowǔ', meaning: 'to dance' },
          { word: '睡觉', pinyin: 'shuìjiào', meaning: 'to sleep' },
          { word: '打电话', pinyin: 'dǎ diànhuà', meaning: 'to make a phone call' },
        ],
      },
      {
        type: 'contrast-table',
        id: 'sv1-contrast',
        title: '帮忙 vs 帮助 — where the object goes',
        columns: ['帮忙 (separable V+O)', '帮助 (plain transitive verb)'],
        rows: [
          ['帮我个忙 · 帮了他一个忙', '帮助我 · 帮助了他'],
          ['object slot inside is 忙 — no room for a patient (*帮忙他)', 'object slot is free — takes the helped person (帮助他)'],
          ['counting instances: 帮过三次忙', 'counting objects: 帮助过三个学生'],
        ],
        note: '帮个忙 is the colloquial instantiated form (measure 个 + 忙). 帮助 answers "help whom?"; 帮忙 answers "help with what?" — the person rides on 给/替: 给他帮忙、替他帮忙。',
      },
      {
        type: 'word-order-transformer',
        id: 'sv1-transformer',
        title: 'English keeps the verb whole; Chinese interleaves',
        steps: [
          {
            en: 'I helped him once.',
            zh: '我帮了他一次忙。',
            note: 'Past 了 and frequency 一次 both squeeze between 帮 and 忙.',
          },
          {
            en: 'We danced for a while.',
            zh: '我们跳了一会儿舞。',
            note: 'Duration 一会儿 sits inside: 跳 + 一会儿 + 舞.',
          },
          {
            en: 'I took a shower after getting up.',
            zh: '我起床以后洗了个澡。',
            note: '起床 stays whole in the time clause; 洗澡 splits with measure 个.',
          },
          {
            en: 'I have met her twice.',
            zh: '我跟她见过两次面。',
            note: 'The person goes with 跟/和, the frequency inside: 见 + 过 + 两次 + 面.',
          },
        ],
        explanation:
          'Whatever English stacks around the verb — tense, duration, frequency — Chinese inserts it between the verb half and the object half of the 离合词.',
      },
      {
        type: 'examples',
        id: 'sv1-examples',
        title: 'Real separations in the wild',
        items: [
          {
            hanzi: '你能帮我个忙吗？',
            pinyin: 'nǐ néng bāng wǒ ge máng ma?',
            translation: 'Can you do me a favor?',
            note: 'Person + measure inside: 帮 + 我 + 个 + 忙.',
          },
          {
            hanzi: '我昨天晚上洗了个澡，然后就去睡了。',
            pinyin: 'wǒ zuótiān wǎnshang xǐ le ge zǎo, ránhòu jiù qù shuì le.',
            translation: 'I took a shower last night and then went straight to sleep.',
            note: '了 + 个 inside 洗澡.',
          },
          {
            hanzi: '我们明天下午跟客户见面。',
            pinyin: 'wǒmen míngtiān xiàwǔ gēn kèhù jiànmiàn.',
            translation: 'We are meeting the client tomorrow afternoon.',
            note: '客户 rides on 跟 — the object slot of 见面 is already 面.',
          },
          {
            hanzi: '昨天晚会上我们跳了一会儿舞。',
            pinyin: 'zuótiān wǎnhuì shang wǒmen tiào le yíhuìr wǔ.',
            translation: 'We danced for a while at the party last night.',
            note: 'Duration 一会儿 between 跳 and 舞.',
          },
          {
            hanzi: '中午我睡了一觉，精神好多了。',
            pinyin: 'zhōngwǔ wǒ shuì le yí jiào, jīngshen hǎo duō le.',
            translation: 'I took a nap at noon and feel much better.',
            note: '一觉 is the classic dynamic measure for sleep: 睡 + 一觉.',
          },
        ],
      },
      {
        type: 'dialogue',
        id: 'sv1-dialogue',
        title: 'Asking a favor (见面 · 打电话 · 帮忙 all split apart)',
        lines: [
          {
            speaker: 'A',
            hanzi: '明天下午你有空吗？',
            pinyin: 'míngtiān xiàwǔ nǐ yǒu kòng ma?',
            translation: 'Are you free tomorrow afternoon?',
          },
          {
            speaker: 'B',
            hanzi: '有啊，怎么了？',
            pinyin: 'yǒu a, zěnme le?',
            translation: 'Yes — what is up?',
          },
          {
            speaker: 'A',
            hanzi: '我想跟你见个面，聊聊那个项目。',
            pinyin: 'wǒ xiǎng gēn nǐ jiàn ge miàn, liáoliao nàge xiàngmù.',
            translation: 'I would like to meet you and talk about that project.',
          },
          {
            speaker: 'B',
            hanzi: '好啊。你先给我打个电话，定个时间。',
            pinyin: 'hǎo a. nǐ xiān gěi wǒ dǎ ge diànhuà, dìng ge shíjiān.',
            translation: 'Sure. Give me a call first to fix a time.',
          },
          {
            speaker: 'A',
            hanzi: '行，我明天上午打给你。',
            pinyin: 'xíng, wǒ míngtiān shàngwǔ dǎ gěi nǐ.',
            translation: 'OK, I will call you tomorrow morning.',
          },
          {
            speaker: 'B',
            hanzi: '那就明天见！',
            pinyin: 'nà jiù míngtiān jiàn!',
            translation: 'See you tomorrow then!',
          },
        ],
      },
      {
        type: 'exercise',
        id: 'sv1-ex-cloze',
        exercise: {
          kind: 'cloze',
          id: 'sv1-ex-cloze',
          sentence: '我想请你帮一个_。',
          accepted: ['忙'],
          translation: 'I want to ask you for a favor.',
          explanation: '帮忙 separates: 帮 + 一个 + 忙. The blank is the object half.',
          dimension: 'reading',
        },
      },
      {
        type: 'exercise',
        id: 'sv1-ex-gc',
        exercise: {
          kind: 'grammar-correction',
          id: 'sv1-ex-gc',
          wrong: '我帮忙了他。',
          correct: '我帮了他一个忙。',
          explanation:
            '了 and the measure phrase go between 帮 and 忙 — the compound never glues 了 to its end as a past tense. With a beneficiary the natural form is 帮了他一个忙 (or simply 帮助了他 with the plain transitive verb).',
          dimension: 'grammar',
        },
      },
      {
        type: 'exercise',
        id: 'sv1-ex-order',
        exercise: {
          kind: 'sentence-order',
          id: 'sv1-ex-order',
          english: 'I took a shower after getting up.',
          tokens: ['洗了', '澡', '我', '个', '起床', '以后'],
          answer: ['我', '起床', '以后', '洗了', '个', '澡'],
          explanation: 'Time clause first (我起床以后)， then 洗了个澡 — measure 个 inside the compound.',
          dimension: 'grammar',
        },
      },
      {
        type: 'exercise',
        id: 'sv1-ex-mcq',
        exercise: {
          kind: 'mcq',
          id: 'sv1-ex-mcq',
          prompt: 'Which sentence is correct Mandarin?',
          promptHanzi: '哪一句是对的？',
          options: ['我帮忙了他。', '我帮了他一个忙。', '我帮忙他了。', '我帮了一个他忙。'],
          answerIndex: 1,
          explanation:
            '帮忙 cannot take 他 as patient, and 了 cannot glue to the end. The real form splits: 帮 + 了 + 一个 + 忙. Pronouns ride inside as possessives (帮我个忙) or before the measure, never after the object half.',
          dimension: 'meaning',
        },
      },
      {
        type: 'exercise',
        id: 'sv1-ex-fw',
        exercise: {
          kind: 'free-writing',
          id: 'sv1-ex-fw',
          prompt: 'Describe your day yesterday using at least three separable verbs (起床 · 洗澡 · 见面 · 聊天 · 睡觉 · 打电话). 用中文写。',
          minChars: 30,
          sampleAnswer:
            '我今天早上六点起床，起床以后洗了个澡。下午我跟朋友见了面，聊了一会儿天。晚上十一点我就睡觉了，睡得特别好。',
          explanation:
            'Check your own writing: did 了/过/measure words land between the halves (见了面、聊了一会儿天)? Did people ride 跟/给 rather than become objects?',
          dimension: 'production',
        },
      },
      {
        type: 'exercise',
        id: 'sv1-ex-listen',
        exercise: {
          kind: 'listening',
          id: 'sv1-ex-listen',
          audioText: '我昨天晚上十一点才到家，到家以后洗了个澡就睡觉了。',
          question: 'What did the speaker do after getting home?',
          options: ['Took a shower and then slept.', 'Had dinner first.', 'Called a friend.', 'Watched a movie.'],
          answerIndex: 0,
          explanation: '洗了个澡 — measure 个 inside 洗澡; 就睡觉了 = went straight to bed.',
          dimension: 'listening',
        },
      },
      {
        type: 'recap',
        id: 'sv1-recap',
        title: 'Recap — open the word, place the particle',
        body: '离合词 = a verb and its object glued together. Aspect markers, measures, durations and complements all go between the halves: 帮个忙 · 帮了他一次忙 · 洗完澡 · 睡个好觉 · 见过一次面 · 跳了一会儿舞. People travel with 跟/给: 跟他见面、给我打电话. If a duration feels awkward squeezed in (long 聊天/跑步/游泳 stretches), copy the verb — 聊天聊了两个小时、跑步跑了四十分钟 — that is real Mandarin, not a failure.',
      },
    ],
    createdAt: now,
    updatedAt: now,
  };

  const lesson2: LessonRow = {
    id: 'grammar-compare-01-l1',
    schemaVersion: 1,
    title: 'Perspective and comparison — 对 family + 更',
    level: 'HSK 3',
    subtitle: '对……来说 · 对……有帮助 / 感兴趣 · 更 · 比 · 越来越',
    source: 'offline-curriculum',
    chapterId: 'grammar-compare-01',
    kind: 'curriculum',
    version: 1,
    promptVersion: 1,
    objectives: [
      'Frame a judgment from someone\u2019s perspective with 对……来说',
      'Say what helps, interests or influences whom with 对……有帮助、对……感兴趣、对……有影响',
      'Compare two things with 比 + (更) + adjective and 和……相比 without degree-word traps (*比昨天很冷)',
      'Track rising degree with 越来越…… and mark difference with 与……不同',
    ],
    prerequisites: [
      'Adjective predicates with 很 (这个很难)',
      'The preposition 对 marking attitude targets (对他笑、对大家说)',
      'Numbers and time expressions (半个小时)',
      'Separable verbs Ⅰ (打电话 appears in the exercises)',
    ],
    targetVocab: [
      { word: '对', pinyin: 'duì', meaning: 'to; toward (marks the target of an attitude or comparison)' },
      { word: '来说', pinyin: 'táishuō', meaning: 'speaking (fixed in 对……来说: "from …\u2019s perspective")' },
      { word: '更', pinyin: 'gèng', meaning: 'even more (degree adverb before adjectives)' },
      { word: '比', pinyin: 'bǐ', meaning: 'than (comparison preposition)' },
      { word: '感兴趣', pinyin: 'gǎnxìngqù', meaning: 'to be interested (subject + 对 + topic + 感兴趣)' },
      { word: '帮助', pinyin: 'bāngzhù', meaning: 'help (noun or plain transitive verb — as in 对……有帮助)' },
    ],
    grammarRefs: ['G-dui-laishuo', 'G-dui-ganxingqu', 'G-dui-you-bangzhu', 'G-geng', 'G-bi', 'G-yuelaiyue'],
    blocks: [
      {
        type: 'core-intuition',
        id: 'cmp1-core',
        title: '对 is a pointing finger: who or what is affected',
        body: '对 points at a target: 对我 = "toward me". Add 来说 and you get a perspective: 对我来说 "as far as I am concerned". Add 有帮助 and the target gains something: 对我有帮助 "it helps me". Add 感兴趣 and the target becomes interesting TO someone: 我对它感兴趣. The same finger anchors comparisons via 比 "than" (他比我高), where 更 is an optional intensifier, never a required extra.',
      },
      {
        type: 'word-order-formula',
        id: 'cmp1-formula',
        title: 'The 对-family formulas',
        formula:
          '对 + [谁/什么] + 来说 + [判断] ｜ [谁] + 对 + [什么] + (很) + 感兴趣 ｜ [什么] + 对 + [谁] + (很) + 有帮助 / 有影响 ｜ [谁] + 对 + [什么] + 负责',
        explanation:
          'The 对-phrase always introduces the affected party, and the predicate follows it. The person is never the direct object of these pattern verbs — and the topic never trails 感兴趣 (*很感兴趣中国历史). In 比-comparisons drop 很 after the 比-object; use 更 or 得多/多了 for the gap.',
      },
      {
        type: 'vocab-cards',
        id: 'cmp1-vocab',
        title: 'Target vocabulary',
        items: [
          { word: '对', pinyin: 'duì', meaning: 'to; toward (marks the target of an attitude or comparison)' },
          { word: '来说', pinyin: 'táishuō', meaning: 'speaking (fixed in 对……来说: "from …\u2019s perspective")' },
          { word: '更', pinyin: 'gèng', meaning: 'even more (degree adverb before adjectives)' },
          { word: '比', pinyin: 'bǐ', meaning: 'than (comparison preposition)' },
          { word: '感兴趣', pinyin: 'gǎnxìngqù', meaning: 'to be interested (subject + 对 + topic + 感兴趣)' },
          { word: '帮助', pinyin: 'bāngzhù', meaning: 'help (noun or plain transitive verb — as in 对……有帮助)' },
        ],
      },
      {
        type: 'contrast-table',
        id: 'cmp1-contrast',
        title: 'Three 对-patterns, three jobs',
        columns: ['Pattern', 'What it asserts & what follows'],
        rows: [
          [
            '对……来说 — a viewpoint',
            'A full judgment clause follows: 对我来说，听力最难。("As far as I am concerned …")',
          ],
          [
            '对……(很)有帮助 — a benefit',
            'A 有-predicate: 这本词典对学中文的学生很有帮助。("… helps …")',
          ],
          [
            '对……感兴趣 — an interest',
            'The experiencer is the SUBJECT: 我对中国历史很感兴趣。("I am interested in …")',
          ],
        ],
        note: 'Do not stack the frames: *对我来说很感兴趣…… fires two 对-patterns at once. Pick one — 对我来说，学汉语很有意思 OR 我对学汉语很感兴趣.',
      },
      {
        type: 'word-order-transformer',
        id: 'cmp1-transformer',
        title: 'Substituting the target of 对',
        steps: [
          {
            en: 'For me, characters are hardest.',
            zh: '对我来说，汉字最难。',
            note: 'Perspective frame + judgment clause.',
          },
          {
            en: 'For mum, travelling is too tiring.',
            zh: '对妈妈来说，旅游太累了。',
            note: 'Same frame, new person — swap the noun after 对.',
          },
          {
            en: 'This podcast helps my listening a lot.',
            zh: '这个播客对我的听力很有帮助。',
            note: 'The 有帮助 pattern: the beneficiary follows 对.',
          },
          {
            en: 'I am very interested in AI courses.',
            zh: '我对人工智能的课很感兴趣。',
            note: '感兴趣: experiencer as subject, topic after 对.',
          },
        ],
        explanation:
          'The 对-phrase keeps its slot; swap the noun after 对 to change who is affected — perspective, benefit, or interest. The frame itself never moves.',
      },
      {
        type: 'examples',
        id: 'cmp1-examples',
        title: 'Same finger, different patterns',
        items: [
          {
            hanzi: '对我来说，学汉语最难的是听力。',
            pinyin: 'duì wǒ táishuō, xué Hànyǔ zuì nán de shì tīnglì.',
            translation: 'For me, the hardest part of learning Chinese is listening.',
          },
          {
            hanzi: '老师发的录音对我的发音很有帮助。',
            pinyin: 'lǎoshī fā de lùyīn duì wǒ de fāyīn hěn yǒu bāngzhù.',
            translation: 'The recordings the teacher posts really help my pronunciation.',
          },
          {
            hanzi: '我对中国的书法很感兴趣。',
            pinyin: 'wǒ duì Zhōngguó de shūfǎ hěn gǎnxìngqù.',
            translation: 'I am very interested in Chinese calligraphy.',
          },
          {
            hanzi: '跟坐飞机相比，坐高铁更方便。',
            pinyin: 'gēn zuò fēijī xiāngbǐ, zuò gāotiě gèng fāngbiàn.',
            translation: 'Compared with flying, taking the high-speed train is more convenient.',
          },
          {
            hanzi: '我觉得口语越来越容易，汉字越来越难。',
            pinyin: 'wǒ juéde kǒuyǔ yuèláiyuè róngyì, Hànzì yuèláiyuè nán.',
            translation: 'I feel spoken Chinese gets easier and easier, characters harder and harder.',
          },
        ],
      },
      {
        type: 'dialogue',
        id: 'cmp1-dialogue',
        title: 'Comparing study methods',
        lines: [
          {
            speaker: 'A',
            hanzi: '学汉语，你觉得什么最难？',
            pinyin: 'xué Hànyǔ, nǐ juéde shénme zuì nán?',
            translation: 'Learning Chinese — what do you find hardest?',
          },
          {
            speaker: 'B',
            hanzi: '对我来说，听力最难。你呢？',
            pinyin: 'duì wǒ táishuō, tīnglì zuì nán. nǐ ne?',
            translation: 'For me, listening is the hardest. And you?',
          },
          {
            speaker: 'A',
            hanzi: '我跟你不同，我觉得汉字更有意思。',
            pinyin: 'wǒ gēn nǐ bùtóng, wǒ juéde Hànzì gèng yǒu yìsi.',
            translation: 'I am different from you — I find characters more interesting.',
          },
          {
            speaker: 'B',
            hanzi: '那咱们互相帮助吧！你教我认字，我陪你练听力。',
            pinyin: 'nà zánmen hùxiāng bāngzhù ba! nǐ jiāo wǒ rènzì, wǒ péi nǐ liàn tīnglì.',
            translation: 'Then let us help each other! You teach me characters, I will practise listening with you.',
          },
          {
            speaker: 'A',
            hanzi: '好啊，这样我的听力也会越来越好的。',
            pinyin: 'hǎo a, zhèyàng wǒ de tīnglì yě huì yuèláiyuè hǎo de.',
            translation: 'Great — that way my listening will keep getting better too.',
          },
        ],
      },
      {
        type: 'exercise',
        id: 'cmp1-ex-cloze',
        exercise: {
          kind: 'cloze',
          id: 'cmp1-ex-cloze',
          sentence: '对刚来中国的学生_，坐地铁一开始有点儿难。',
          accepted: ['来说'],
          translation: 'For students who just arrived in China, taking the metro is a bit hard at first.',
          explanation: '对 + person + 来说 frames the perspective; the judgment clause follows. Dropping 来说 (*对我，……) is a classic learner error.',
          dimension: 'reading',
        },
      },
      {
        type: 'exercise',
        id: 'cmp1-ex-gc1',
        exercise: {
          kind: 'grammar-correction',
          id: 'cmp1-ex-gc1',
          wrong: '对我来说，我很感兴趣中国历史。',
          correct: '我对中国历史很感兴趣。',
          explanation:
            'Two 对-frames stacked. 感兴趣 takes the experiencer as subject and its topic on 对: 我 + 对 + 中国历史 + 很 + 感兴趣. To keep the perspective frame instead: 对我来说，中国历史很有意思.',
          dimension: 'grammar',
        },
      },
      {
        type: 'exercise',
        id: 'cmp1-ex-gc2',
        exercise: {
          kind: 'grammar-correction',
          id: 'cmp1-ex-gc2',
          wrong: '今天比昨天很冷。',
          correct: '今天比昨天冷多了。',
          explanation:
            '很/非常 cannot directly follow the 比-object. Mark the gap with 更 (今天比昨天更冷) or a degree complement (冷多了 / 冷得多 / 冷一点儿).',
          dimension: 'grammar',
        },
      },
      {
        type: 'exercise',
        id: 'cmp1-ex-order',
        exercise: {
          kind: 'sentence-order',
          id: 'cmp1-ex-order',
          english: 'To me, learning characters is the hardest.',
          tokens: ['来说', '汉字', '对', '我', '学', '最难'],
          answer: ['对', '我', '来说', '学', '汉字', '最难'],
          explanation: 'Perspective frame first (对……来说)， then the judgment 学汉字最难.',
          dimension: 'grammar',
        },
      },
      {
        type: 'exercise',
        id: 'cmp1-ex-mcq',
        exercise: {
          kind: 'mcq',
          id: 'cmp1-ex-mcq',
          prompt: 'Which sentence is correct Mandarin?',
          promptHanzi: '哪一句是对的？',
          options: [
            '我很感兴趣中国历史。',
            '我对中国历史很感兴趣。',
            '对我来说中国历史很感兴趣。',
            '中国历史对很感兴趣我。',
          ],
          answerIndex: 1,
          explanation:
            'The experiencer is the subject and the topic rides on 对: 我 + 对 + 中国历史 + 很 + 感兴趣. The others misplace the topic, stack two 对-frames, or reverse the roles entirely.',
          dimension: 'meaning',
        },
      },
      {
        type: 'exercise',
        id: 'cmp1-ex-fw',
        exercise: {
          kind: 'free-writing',
          id: 'cmp1-ex-fw',
          prompt: '用“对……来说”和“比”各写一句话：对你来说，学汉语时什么最难、什么最容易？Write at least two sentences in Chinese.',
          minChars: 30,
          sampleAnswer: '对我来说，听力比口语难。跟汉字相比，我更喜欢口语，因为可以跟人聊天。',
          explanation:
            'One 对……来说 frame + one 比 comparison — remember: no 很 directly after 比, and do not stack two 对-patterns in one clause.',
          dimension: 'production',
        },
      },
      {
        type: 'exercise',
        id: 'cmp1-ex-listen',
        exercise: {
          kind: 'listening',
          id: 'cmp1-ex-listen',
          audioText: '对我来说，听比说难，所以我每天听半个小时播客。',
          question: 'What does the speaker find harder?',
          options: ['Listening (听)', 'Speaking (说)', 'Reading (读)', 'Writing (写)'],
          answerIndex: 0,
          explanation: '听比说难 — a 比-comparison inside the 对……来说 perspective frame; 半个小时播客 = half an hour of podcasts.',
          dimension: 'listening',
        },
      },
      {
        type: 'exercise',
        id: 'cmp1-ex-speak',
        exercise: {
          kind: 'speaking',
          id: 'cmp1-ex-speak',
          phrase: '对我来说，学汉语最难的是汉字。',
          pinyin: 'duì wǒ táishuō, xué Hànyǔ zuì nán de shì Hànzì.',
          translation: 'For me, the hardest part of learning Chinese is the characters.',
          coaching:
            '对 duì is a full falling tone; 来说 lái-shuō: rise on 来, flat-high on 说. Pause briefly after 来说 — the perspective frame ends there, then deliver the judgment.',
          dimension: 'pronunciation',
        },
      },
      {
        type: 'recap',
        id: 'cmp1-recap',
        title: 'Recap — point, then judge',
        body: '对 points at the affected one. 来说 turns it into a viewpoint (对我来说，……)； 有帮助/有影响 say what benefits or moves it; 感兴趣 puts the person in front and the topic after 对. In 比-comparisons drop 很 (*比昨天很冷) and treat 更 as optional emphasis. 越来越 tracks a rising degree; 与……不同 marks a plain difference; 除了……还/都 adds or excludes.',
      },
    ],
    createdAt: now,
    updatedAt: now,
  };

  return [lesson1, lesson2];
}
