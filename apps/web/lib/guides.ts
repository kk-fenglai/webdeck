// The how-to pages behind the landing page's guides and examples (/guides/<slug>), readable without an account.
// Every step describes what the product does today; change the step when the product changes.
import { translate, type Lang } from "@/lib/i18n/core";

/** Both languages, side by side. `[[…]]` is a label in the product, named by its t() key, so it reads as on screen. */
type Text = Record<Lang, string>;

export type Guide = {
  slug: string;
  kind: "guide" | "example";
  img: string;
  /** Above the title on the landing card. */
  tag: Text;
  title: Text;
  /** Under the title on the landing card: who it is for, or what it shows. */
  note: Text;
  intro: Text;
  steps: { title: Text; body: Text }[];
  tips: Text[];
};

export const GUIDES: Guide[] = [
  {
    slug: "knowledge-base", kind: "guide", img: "1517048676732-d65bc937f952",
    tag: { zh: "知识库", en: "Knowledge base" },
    title: { zh: "怎样把旧 PPT 和报价单导进知识库", en: "Bringing old decks and price lists into the knowledge base" },
    note: { zh: "适合：业务员", en: "For sales reps" },
    intro: {
      zh: "知识库把散在 PPT、PDF 和 Excel 里的产品资料整理成产品卡片：型号、价格、起订量、交期、认证和参数各归各位，并记下出自哪个文件。你审核过的卡片，AI 写页面时会引用。",
      en: "The knowledge base turns product details scattered over decks, PDFs and spreadsheets into product cards: model, price, MOQ, lead time, certificates and specs, each with the file it came from. The AI draws on the cards you approve when it writes a page.",
    },
    steps: [
      {
        title: { zh: "上传资料", en: "Upload your files" },
        body: {
          zh: "登录后点左侧的[[知识库]]，在[[上传资料]]里选文件，点[[上传并抽取]]。支持 PDF、Excel、CSV、PPT 和 Word，单个文件不超过 50 MB。图片不会整理成产品卡片。公司网站上的产品页可以在[[导入网页]]里填网址。",
          en: "After signing in, open [[知识库]] on the left, choose files under [[上传资料]] and click [[上传并抽取]]. It takes PDF, Excel, CSV, PowerPoint and Word, up to 50 MB each. Images are not turned into product cards. For a product page on your website, enter its address under [[导入网页]].",
        },
      },
      {
        title: { zh: "等它抽取完", en: "Let it extract" },
        body: {
          zh: "抽取在后台进行，页面会自动更新进度，不用刷新。Excel 和 CSV 按表头直接读，表头里要有“型号”“产品型号”或“货号”这样一列，没有就整理不出卡片，文件下面会写明原因；价格、起订量、交期也各用一列写清楚。像成本、毛利、“勿外传”这样的内部列不会收进卡片，文件下面会列出来，需要的可以点[[加回来]]。PDF、PPT、Word 和网页由 AI 读，AI 用不了时会显示[[失败]]。",
          en: "Extraction runs in the background, and the page shows how far it is without a refresh. Excel and CSV are read by their header row. It needs a column named Model, Product Model or SKU, or no cards come out and the file's row says why. Give price, MOQ and lead time a clearly named column each. Internal columns, such as cost, margin or “do not share”, stay out of the cards. The file's row lists them, and [[加回来]] puts one in. The AI reads PDFs, decks, Word files and web pages, and they show [[失败]] when the AI isn't available.",
        },
      },
      {
        title: { zh: "逐张核对产品卡片", en: "Check the product cards" },
        body: {
          zh: "打开[[产品卡片]]，点开一张就能改每个字段。字段旁边标着来自哪个文件的第几页，Excel 标的是工作表的名字，点一下能打开原文件。没问题就点[[待审核 · 点击通过]]，没通过的卡片 AI 不会引用。管理员可以用[[全部标为已审核]]一次通过，含内部信息的卡片除外，要单独确认。",
          en: "Open [[产品卡片]] and click a card to edit any field. Next to a field you see the file and page it came from, or the sheet name for Excel, and a click opens that file. When a card is right, click [[待审核 · 点击通过]]. The AI does not use cards that are still pending. An admin can pass them all with [[全部标为已审核]], except cards with internal details, which need their own confirmation.",
        },
      },
      {
        title: { zh: "让 AI 引用这些卡片", en: "Have the AI use the cards" },
        body: {
          zh: "在首页写要求时带上型号或品名，例如“给德国客户介绍 K-200，写上价格和交期”，AI 会引用对应的已审核卡片，不用再附那份报价单。只说“做一份产品目录”，它会参考全部已审核的卡片，一次最多 40 张。幻灯片里来自卡片的数字，打开[[数据]]能看到是哪张卡片、出自哪个文件。自由页面没有[[数据]]，要自己对照卡片核对。",
          en: "Name the model or product in your request on the home page, for example “Introduce the K-200 to a German buyer, with price and lead time”. The AI draws on the approved cards that match, so you need not attach the price list again. If you only ask for “a product catalogue”, it looks at all approved cards, up to 40 at a time. For slides, open [[数据]] to see which card and file a number came from. Free pages have no [[数据]], so check them against the cards yourself.",
        },
      },
      {
        title: { zh: "固定品牌名和型号的译法", en: "Fix how names are translated" },
        body: {
          zh: "在[[术语表]]里添加品牌名、型号和材料名。之后把幻灯片翻译成别的语言时，这些词按你定的写法来。某种语言留空，就表示原样保留。",
          en: "Add brand names, models and materials under [[术语表]]. When you translate slides later, those words come out the way you set them. A language left empty keeps the word as it is.",
        },
      },
    ],
    tips: [
      {
        zh: "产品卡片属于你当前所在的空间，AI 只引用这个空间里审核过的卡片。卡片放在公司、你却在个人空间时，AI 引用不到：先点左上角的 Allpage，在[[切换空间]]里选公司，再新建页面。只有一个空间时没有这一项，不用切换。",
        en: "Product cards belong to the space you are in, and the AI only uses the approved cards of that space. If the cards are in your company and you are in your personal space, the AI cannot use them. Click Allpage at the top left, pick the company under [[切换空间]], then start the page. If you have only one space, the option is not there and you need not switch.",
      },
      {
        zh: "要求和卡片不是同一种语言时，写上型号最稳妥，只写品名可能对不上。",
        en: "When your request and the cards are in different languages, give the model number. A product name alone may not match.",
      },
      {
        zh: "这次的报价和卡片不一样，就把新报价写进要求或附上文件。AI 被要求以你这次给的为准，卡片不会变。",
        en: "If this quote differs from the card, write the new price in your request or attach the file. The AI is told to use what you give it this time. The card itself does not change.",
      },
      {
        zh: "手工改过的字段会失去原来的来源标记，因为它已经不是文件里的原文。",
        en: "A field you edit by hand loses its source mark, because it no longer says what the file says.",
      },
    ],
  },
  {
    slug: "one-sentence", kind: "guide", img: "1553028826-f4804a6dba3b",
    tag: { zh: "方案", en: "Proposals" },
    title: { zh: "一句话该怎么写，AI 才写得准", en: "What to say in one sentence so the AI gets it right" },
    note: { zh: "适合：业务员", en: "For sales reps" },
    intro: {
      zh: "AI 只用三样东西：你说的话、你附上的文件，还有知识库里已审核、和要求相关的产品卡片。这些里面没有的，它会标成待补充，留给你填。所以关键不是写得长，而是把事实说全。",
      en: "The AI works from three things: what you say, the files you attach, and the approved product cards in your knowledge base that fit the request. What none of them says, it marks as still to be confirmed. So the sentence does not need to be long. It needs the facts.",
    },
    steps: [
      {
        title: { zh: "说清给谁、做什么、有哪些数字", en: "Say who it is for, what it is, and the numbers" },
        body: {
          zh: "例如：“给德国客户做一份橱柜报价方案，白橡木门板，单价 180 美元，起订量 30 套，交期 40 天，付款方式还没定。”没定的事也说出来，它会留出位置。",
          en: "For example: “A cabinet quotation for a German buyer. White oak doors, 180 USD per set, MOQ 30 sets, 40 days lead time, payment terms not decided yet.” Mention what is still open too, and it leaves room for it.",
        },
      },
      {
        title: { zh: "把材料一起拖进去", en: "Drop your files in with it" },
        body: {
          zh: "首页的输入框一次收 10 个文件，Word、Excel、PPT、PDF 和图片都行。文件里已经有的数字不用再打一遍，说“按附件里的报价”就可以。产品已经在[[知识库]]里审核过的，写上型号，不附文件也行。Excel 或 CSV 里有成本、毛利这类像内部信息的列时，AI 开始写之前会先问你。给客户看的选[[不带，开始写]]，做内部汇报选[[带上，开始写]]。以后想改，在对话框上方的提示里点[[带上]]或[[以后不带]]，从下一次修改起生效，已经写进去的内容不会自动删掉。放错了文件，点文件名旁边的叉，或在左边的[[素材]]里移除，AI 就不会再读到它。没有别处在用的上传会永久删掉，要用得重新上传，移除前会先告诉你。已经写进页面的内容还在，要自己检查。PDF 和 Word 里的内部信息认不出是哪一列，请先自己删掉。",
          en: "The box on the home page takes up to 10 files at a time: Word, Excel, PowerPoint, PDF and images. There is no need to retype numbers that are in a file. “Use the prices in the attachment” is enough. For a product already approved in [[知识库]], the model number will do, with no file. If an Excel or CSV file has columns that look internal, such as cost or margin, you are asked before the AI starts. Choose [[不带，开始写]] for something a customer will read, or [[带上，开始写]] for an internal report. To change it later, click [[带上]] or [[以后不带]] in the note above the chat box. It applies from the next change on, and does not remove what is already written. If you added the wrong file, click the cross beside its name, or remove it under [[素材]] on the left, and the AI will not read it again. An upload used nowhere else is deleted for good, and you would have to upload it again to use it. You are told before it is removed. What is already on the page stays, so check it yourself. Internal details in PDF and Word files cannot be told apart by column, so take them out first.",
        },
      },
      {
        title: { zh: "选类型和风格，再发送", en: "Pick a type and a style, then send" },
        body: {
          zh: "输入框下面选[[幻灯片]]或[[自由页面]]。幻灯片一页讲一件事，能放映，也能导出 PDF；自由页面是一整张网页，适合活动介绍或问卷。幻灯片还可以先选[[风格]]，之后也能换。看到 AI 开始写了，就可以离开页面，写完会自动保存，回来接着看。",
          en: "Under the box, choose [[幻灯片]] or [[自由页面]]. Slides make one point each, can be presented and export to PDF. A free page is one whole web page, good for an event or a survey. For slides you can also choose a [[风格]] first, and change it later. Once you see the AI writing, you can leave the page. The result is saved when it is done, and you can pick it up when you come back.",
        },
      },
      {
        title: { zh: "接着用一句话改", en: "Keep changing it, a sentence at a time" },
        body: {
          zh: "在左边点中一页，再说“这页改成三条，每条不超过 15 个字”，它就只改这一页。不选页，就是改整份。改几个字的话，直接在预览里点那段文字。",
          en: "Click a slide on the left and say “Make this three points, under ten words each”, and only that slide changes. With no slide selected, it changes the whole set. To fix a few words, click the text in the preview.",
        },
      },
      {
        title: { zh: "发出前补齐空缺", en: "Fill the gaps before you send" },
        body: {
          zh: "AI 不知道的地方会高亮标出来。逐个补上：点文字直接改，或者告诉 AI 答案。发布前，[[发布]]窗口会提示还有几处待补充，幻灯片还会写明在第几页。幻灯片可以再打开[[数据]]，看这一页的数字来自哪个文件或哪张产品卡片。",
          en: "Whatever the AI did not know is highlighted. Fill in each one by clicking the text, or by telling the AI the answer. Before you publish, the [[发布]] window tells you how many are left and, for slides, on which ones. For slides, also open [[数据]] to see which file or product card the numbers came from.",
        },
      },
    ],
    tips: [
      { zh: "语气和长度也可以说：“给老板看，5 页以内，先讲结论。”", en: "You can set tone and length too: “For my boss, five slides at most, conclusion first.”" },
      { zh: "改坏了不要紧。[[更多]]里的[[版本]]能退回到之前任何一版。", en: "A change you don't like is easy to undo. [[版本]] under [[更多]] takes you back to any earlier version." },
      { zh: "AI 也会出错。价格、交期和认证，发出前自己核对一遍。", en: "The AI can be wrong. Check prices, lead times and certificates yourself before you send." },
    ],
  },
  {
    slug: "monthly-report", kind: "guide", img: "1524508762098-fd966ffb6ef9",
    tag: { zh: "汇报", en: "Reports" },
    title: { zh: "部门月报：从一堆 Excel 到一份汇报", en: "Monthly reports, from a pile of spreadsheets to one report" },
    note: { zh: "适合：部门负责人", en: "For department heads" },
    intro: {
      zh: "把当月的表格和周报交给 AI，它写出初稿，并给每个数字记下出自哪张表的哪一格。你核对数字，补上原因和下一步。",
      en: "Give the AI this month's spreadsheets and weekly notes. It writes a first draft and records which sheet and cell each number came from. You check the numbers and add the reasons and next steps.",
    },
    steps: [
      {
        title: { zh: "先建好部门（只做一次）", en: "Set up the department (once)" },
        body: {
          zh: "管理员在[[设置]]里打开[[部门与汇报权限]]，添加部门，周期选[[每月]]，再把成员加进来。",
          en: "An admin opens [[部门与汇报权限]] in [[设置]], adds the department with the cadence [[每月]], and adds its members.",
        },
      },
      {
        title: { zh: "新建这个月的汇报", en: "Create this month's report" },
        body: {
          zh: "点左侧的[[新建]]开始，或在[[看板]]里点[[新建工程]]写名称、选部门。[[时间段]]会按部门的周期填好当月，做上个月的就改一下。汇报用新建的人的界面语言写：界面是中文就写中文，是英文就写英文。",
          en: "Click [[新建]] on the left, or click [[新建工程]] on [[看板]] to give it a name and choose the department. [[时间段]] is filled in with the current month from the cadence. Change it if you are reporting on last month. The report is written in the interface language of the person who creates it, English or Chinese.",
        },
      },
      {
        title: { zh: "把表格拖进对话框", en: "Drop the spreadsheets into the chat" },
        body: {
          zh: "在右边的对话框里放进 Excel 和周报，说清要讲什么，例如：“做 11 月销售汇报，先讲结论，再讲各区域完成率，最后讲风险和下月计划。”表格里有成本、毛利这类列时，默认不交给 AI，要用就在提示里点[[带上]]。",
          en: "Add the Excel files and weekly notes to the chat on the right and say what to cover. For example: “November sales report. Conclusion first, then completion by region, then risks and next month's plan.” Columns such as cost and margin are not given to the AI unless you click [[带上]] in the note above the chat box.",
        },
      },
      {
        title: { zh: "核对每一页的数字", en: "Check the numbers on each slide" },
        body: {
          zh: "点中一页，打开[[数据]]，能看到每个数字来自哪个文件、哪张表、哪一格。合计、差和增长率由系统重新计算，不靠 AI 心算。直接改过的数字会标成[[手动修改]]，并保留原值。",
          en: "Select a slide and open [[数据]] to see the file, sheet and cell behind each number. Sums, differences and growth rates are recalculated by the system, not left to the AI. A number you change is marked [[手动修改]] and keeps its original value.",
        },
      },
      {
        title: { zh: "提交和放映", en: "Submit and present" },
        body: {
          zh: "写好后点[[提交]]，这份汇报就标成已提交，同部门的人按部门的权限看到它。开会时点[[放映]]，一页一页讲。",
          en: "When it is ready, click [[提交]]. The report is marked as submitted, and the department's members see it as the department's settings allow. In the meeting, click [[放映]] and go through it slide by slide.",
        },
      },
    ],
    tips: [
      { zh: "表头写清楚单位和月份，AI 取数更准。", en: "Put units and months in the column headers. The AI picks the right numbers more often." },
      { zh: "要发给公司外的人，再点[[发布]]生成链接。不发布，外面的人打不开。", en: "To send it outside the company, click [[发布]] to get a link. Until you do, nobody outside can open it." },
    ],
  },
  {
    slug: "who-to-follow-up", kind: "guide", img: "1563461660947-507ef49e9c47",
    tag: { zh: "跟进", en: "Follow-up" },
    title: { zh: "客户都打开了，先跟进哪一位", en: "Everyone opened it. Who do you follow up first?" },
    note: { zh: "适合：销售主管", en: "For sales leads" },
    intro: {
      zh: "链接发出去以后，每次打开都有记录：什么时候、什么设备、每一页停了多久。用这些记录排出今天先联系谁。",
      en: "Once a link is out, every opening is recorded: when, on what device, and how long on each slide. Use that to decide who to contact first today.",
    },
    steps: [
      {
        title: { zh: "发布前，想好怎么认出客户", en: "Before publishing, decide how you will tell buyers apart" },
        body: {
          zh: "一个工程只有一个链接，系统按设备区分访问者。想知道是谁，就在[[发布]]时勾选[[需要留邮箱才能查看]]，记录里会显示对方留下的邮箱。重点客户也可以单独做一份，并在[[幻灯片信息]]里填上客户公司。",
          en: "A project has one link, and visitors are told apart by device. To know who they are, tick [[需要留邮箱才能查看]] when you [[发布]], and the records show the email each one left. For a key buyer, make a separate project and fill in the customer company under [[幻灯片信息]].",
        },
      },
      {
        title: { zh: "收到提醒", en: "Get the alert" },
        body: {
          zh: "客户第一次打开，你会收到邮件。想让提醒进企业微信或钉钉群，到[[个人账号]]的[[我的提醒]]里添加[[群机器人]]。",
          en: "You get an email the first time a buyer opens the link. To have alerts in a WeCom or DingTalk group, add a bot at [[群机器人]], in [[我的提醒]] under [[个人账号]].",
        },
      },
      {
        title: { zh: "在看板上看全局", en: "See the whole picture on the dashboard" },
        body: {
          zh: "打开左侧的[[看板]]：本周发出几份、几份被打开、几份[[石沉大海]]。[[客户动态]]按时间列出最近的打开，带国家、设备和停留时长。管理员看到全公司的，其他人只看到自己能打开的内容。",
          en: "Open [[看板]] on the left. It shows how many you sent this week, how many were opened, and how many are in [[石沉大海]]. [[客户动态]] lists the latest openings with country, device and time spent. Admins see the whole company; everyone else sees only what they can open.",
        },
      },
      {
        title: { zh: "点进工程，看每页停留", en: "Open the project and look at time per slide" },
        body: {
          zh: "在工作台打开[[谁看了]]。上面是每页的平均停留，[[时间线]]里有每次打开停得最久的两页。",
          en: "In the studio, open [[谁看了]]. At the top is the average time on each slide. [[时间线]] shows the two slides each visit spent longest on.",
        },
      },
      {
        title: { zh: "排出先后", en: "Put them in order" },
        body: {
          zh: "可以先联系反复打开、又在报价页停得久的；再联系看完但没停在价格上的，问问哪里不清楚；一直没打开的，换个渠道再发一次链接。",
          en: "Start with those who came back and spent time on the price slide. Next, those who read it all but passed over the price: ask what was unclear. For those who never opened it, send the link again another way.",
        },
      },
    ],
    tips: [
      { zh: "客户打开链接时，页面底部有一句话写明会记录哪些访问信息，不用客户点同意。幻灯片滚到最后能看到，放映时不显示；自由页面一直显示在窗口底部。", en: "When a buyer opens the link, a line at the bottom of the page says what is recorded about the visit. They do not have to click to agree. On slides it comes after the last one and is hidden while presenting. On a free page it stays at the bottom of the window." },
      { zh: "你和同事自己打开链接不计入。", en: "Openings by you and your colleagues are not counted." },
      { zh: "同一个链接在好几台设备上打开，可能是被转发了，也可能只是同一个人换了手机。", en: "One link opened on several devices may have been forwarded. It may also be one person switching to a phone." },
      { zh: "停留时间只说明页面开着，不等于对方想买。用它来排顺序，别用它下结论。", en: "Time on a slide means the page was open, not that they want to buy. Use it to set the order, not to draw conclusions." },
    ],
  },
  {
    slug: "one-proposal-many-buyers", kind: "example", img: "1511376979163-f804dff7ad7b",
    tag: { zh: "示例 · 橱柜出口", en: "Example · Cabinet exports" },
    title: { zh: "一份方案，发给二十位买家", en: "One proposal for twenty buyers" },
    note: { zh: "做一份、发一个链接，再从记录里看出先联系谁。", en: "Make it once, send one link, and see from the records who to contact first." },
    intro: {
      zh: "假设你做橱柜出口，展会上拿到二十张名片，想给每个人发同一份产品方案。照下面几步就能做出来并发出去。",
      en: "Say you export cabinets and came home from a trade show with twenty business cards. You want to send everyone the same product proposal. These steps get it made and sent.",
    },
    steps: [
      {
        title: { zh: "用一句话和一份目录起稿", en: "Draft it from one sentence and a catalogue" },
        body: {
          zh: "在首页拖入产品目录和报价单，写：“给欧洲买家做一份英文橱柜产品方案：公司简介、三个主推系列、报价表、交期和付款方式。”选[[幻灯片]]，发送。",
          en: "On the home page, drop in your catalogue and price list and write: “A cabinet proposal for European buyers: company profile, three main series, price table, lead time and payment terms.” Choose [[幻灯片]] and send.",
        },
      },
      {
        title: { zh: "补齐空缺，核对价格", en: "Fill the gaps and check the prices" },
        body: {
          zh: "把高亮的空缺补上。报价那一页点开[[数据]]，对一遍每个价格来自哪一格。",
          en: "Fill in what is highlighted. On the price slide, open [[数据]] and check which cell each price came from.",
        },
      },
      {
        title: { zh: "发布，要求留邮箱", en: "Publish, and ask for an email" },
        body: {
          zh: "点[[发布]]，在[[更多设置]]里勾选[[需要留邮箱才能查看]]，这样二十个人里谁看过一目了然。报价有时效的话，填上[[有效期至]]。",
          en: "Click [[发布]] and, under [[更多设置]], tick [[需要留邮箱才能查看]], so you can tell which of the twenty have read it. If the prices are only good for a while, set [[有效期至]].",
        },
      },
      {
        title: { zh: "发出同一个链接", en: "Send the same link to everyone" },
        body: {
          zh: "用[[复制链接]]，或[[更多设置]]里的[[发到 WhatsApp]]、[[发邮件]]发出去，展会样品上可以贴二维码。对方点开就能看，不用下载。",
          en: "Use [[复制链接]], or [[发到 WhatsApp]] and [[发邮件]] under [[更多设置]]. The QR code can go on your samples. Buyers open it straight away, with nothing to download.",
        },
      },
      {
        title: { zh: "看记录，改了再发布", en: "Read the records, update, publish again" },
        body: {
          zh: "在[[谁看了]]里看哪些邮箱打开过、哪几页停得久。价格变了，改完点[[发布更新]]，大家手里的链接打开就是新的，不用再发一遍。",
          en: "[[谁看了]] shows which emails opened it and where they spent time. When a price changes, edit it and click [[发布更新]]. The link everyone already has opens the new version.",
        },
      },
    ],
    tips: [
      { zh: "每位买家价格不同，就不要共用一个链接，各做一份更稳妥。", en: "If each buyer has a different price, don't share one link. Make a separate project for each." },
      { zh: "要求留邮箱会挡住一部分人。只想让更多人看到，就不勾。", en: "Asking for an email turns some readers away. If reach matters more, leave it off." },
    ],
  },
  {
    slug: "quarterly-sales-report", kind: "example", img: "1507206130118-b5907f817163",
    tag: { zh: "示例 · 部门汇报", en: "Example · Department report" },
    title: { zh: "销售部的季度汇报", en: "A sales team's quarterly report" },
    note: { zh: "拖入 Excel 和周报，AI 起草，每个数字都查得到出处。", en: "Drop in spreadsheets and weekly notes. The AI drafts it, and you can look up where each number came from." },
    intro: {
      zh: "假设你带销售部，下周要向老板讲第三季度。手里有三张月度销售表和十二份周报。照下面几步做出一份能放映的汇报。",
      en: "Say you lead a sales team and present the third quarter to your boss next week. You have three monthly sales sheets and twelve weekly notes. These steps turn them into a report you can present.",
    },
    steps: [
      {
        title: { zh: "新建工程，选部门和季度", en: "Create it under the department and quarter" },
        body: {
          zh: "点左侧的[[新建]]开始，或在[[看板]]里点[[新建工程]]，名称写“第三季度销售汇报”，部门选销售部，[[时间段]]填 2026-Q3。部门还没建的话，先请管理员在[[部门与汇报权限]]里添加，周期选[[每季度]]。",
          en: "Click [[新建]] on the left, or click [[新建工程]] on [[看板]], name it “Q3 sales report”, choose the sales department and set [[时间段]] to 2026-Q3. If the department does not exist yet, ask an admin to add it under [[部门与汇报权限]] with the cadence [[每季度]].",
        },
      },
      {
        title: { zh: "分两次给材料", en: "Hand over the files in two goes" },
        body: {
          zh: "先拖入三张销售表，写：“做第三季度销售汇报：结论、每月销售额对比图、各区域完成率。”看过初稿，再拖入周报，写：“根据周报补上未达标的原因、风险和下季度计划。”",
          en: "First drop in the three sales sheets and write: “Q3 sales report: conclusion, a chart comparing monthly sales, completion by region.” Read the draft, then drop in the weekly notes and write: “Use the weekly notes to add why targets were missed, the risks and next quarter's plan.”",
        },
      },
      {
        title: { zh: "核对图表和增长率", en: "Check the charts and growth rates" },
        body: {
          zh: "点中图表那页，打开[[数据]]。每个数字写着来自哪张表的哪一格，增长率写着用哪两个数算出来。",
          en: "Select the slide with the chart and open [[数据]]. Each number shows its sheet and cell, and a growth rate shows the two numbers it was calculated from.",
        },
      },
      {
        title: { zh: "请同事一起改", en: "Bring in a colleague" },
        body: {
          zh: "在[[更多]]旁边的[[分享]]里添加同事，按需要给查看或编辑权限。同事还没加入公司的，先请管理员在[[设置]]里发邀请。对方要用收到邀请的邮箱登录，邀请 7 天内有效。",
          en: "Next to [[更多]], open [[分享]] and add colleagues with view or edit access. If someone has not joined the company yet, ask an admin to invite them in [[设置]]. They have to sign in with the invited email address, and an invitation lasts 7 days.",
        },
      },
      {
        title: { zh: "提交，然后放映", en: "Submit, then present" },
        body: {
          zh: "点[[提交]]归档到部门这一季度，开会时点[[放映]]。老板想要文件，就在[[更多]]里选[[导出 PDF]]。",
          en: "Click [[提交]] to mark it done for the quarter, and [[放映]] in the meeting. If your boss wants a file, choose [[导出 PDF]] under [[更多]].",
        },
      },
    ],
    tips: [
      { zh: "讲稿可以让 AI 写进备注：“给每页写两三句讲稿，放在备注里。”放映时按 N 键显示。备注会跟着链接一起发出去，别写不想让读者看到的话。", en: "The AI can write your talking points: “Add two or three sentences of speaker notes to each slide.” Press N while presenting to show them. Notes go out with the link, so leave out anything readers should not see." },
    ],
  },
  {
    slug: "german-version", kind: "example", img: "1568992687947-868a62a9f521",
    tag: { zh: "示例 · 多语言", en: "Example · Multilingual" },
    title: { zh: "德语买家看德语版", en: "German buyers read it in German" },
    note: { zh: "同一个链接，按读者的浏览器语言显示，型号和品牌名可以固定不译。", en: "One link that follows the reader's browser language, with models and brand names kept as you set them." },
    intro: {
      zh: "假设你有一份英文产品方案，德国买家想看德语。不用另做一份：翻译加在同一份幻灯片里，用同一个链接。",
      en: "Say you have a proposal in English and a German buyer would rather read German. There is no need for a second copy. The translation lives with the same slides, under the same link.",
    },
    steps: [
      {
        title: { zh: "先固定术语", en: "Fix your terms first" },
        body: {
          zh: "在[[知识库]]的[[术语表]]里加上品牌名、系列名和材料名，填好德语写法；想原样保留就留空。",
          en: "In [[知识库]], open [[术语表]] and add brand, series and material names with their German form. Leave it empty to keep the word unchanged.",
        },
      },
      {
        title: { zh: "把原文改定", en: "Finish the original" },
        body: {
          zh: "先把英文版改到满意。之后再改原文，已有的翻译会标成[[需要同步翻译]]，要重新翻译一次。",
          en: "Get the English right first. If you change it later, existing translations are marked [[需要同步翻译]] and have to be translated again.",
        },
      },
      {
        title: { zh: "追加德语", en: "Add German" },
        body: {
          zh: "在工作台的[[更多]]里打开[[多语言]]，在[[追加语言]]里选 Deutsch，点[[翻译]]。数字、单位、链接和待补充的标记不会被改动。",
          en: "In the studio, open [[多语言]] under [[更多]], choose Deutsch under [[追加语言]] and click [[翻译]]. Numbers, units, links and to-be-confirmed marks are left alone.",
        },
      },
      {
        title: { zh: "预览，请懂德语的人看一眼", en: "Preview it, and have a German speaker look" },
        body: {
          zh: "点[[预览]]查看德语版。机器翻译会有不自然的地方，价格条款和认证的说法尤其值得请人看一遍。",
          en: "Click [[预览]] to see the German version. Machine translation can sound off. Payment terms and certificate wording are worth a second pair of eyes.",
        },
      },
      {
        title: { zh: "发布", en: "Publish" },
        body: {
          zh: "点[[发布]]，翻译好的语言一起上线。德语浏览器打开直接看到德语，右上角可以切换语言。发布以后才加的语言，用[[把语言版本同步到线上链接]]补上。之后改了原文，要先重新翻译再发布。",
          en: "Click [[发布]] and the translated languages go live together. A browser set to German opens the German version, and readers can switch at the top right. For a language added after publishing, use [[把语言版本同步到线上链接]]. If you change the original later, translate again before you publish.",
        },
      },
    ],
    tips: [
      { zh: "除了德语，还支持英语、法语、西班牙语、阿拉伯语、俄语、日语、葡萄牙语和中文。", en: "Besides German, you can add English, French, Spanish, Arabic, Russian, Japanese, Portuguese and Chinese." },
      { zh: "多语言只用于幻灯片，自由页面没有这一项。", en: "Languages are for slides. Free pages do not have them." },
    ],
  },
];

const LABEL = /\[\[(.+?)\]\]/g;

/** The product labels a text names, as t() keys. */
export const labelsIn = (s: string) => [...s.matchAll(LABEL)].map((m) => m[1]);

/** A text in one language, its product labels written as the reader sees them on screen. */
export const guideText = (text: Text, lang: Lang) =>
  text[lang].replace(LABEL, (_, key: string) => (lang === "zh" ? `「${translate(lang, key)}」` : `“${translate(lang, key)}”`));

export type GuideCard = { slug: string; kind: Guide["kind"]; img: string; tag: string; title: string; note: string };

/** The landing page's cards, in one language. */
export const guideCards = (lang: Lang): GuideCard[] =>
  GUIDES.map((g) => ({ slug: g.slug, kind: g.kind, img: g.img, tag: g.tag[lang], title: g.title[lang], note: g.note[lang] }));
