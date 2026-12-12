// Free pages: the creation choice on home, the page studio, its lock and the page-turn messages from the server.
export const PAGES: Record<string, string> = {
  // studio kind labels
  谁看了: "Who viewed",
  页面信息: "Page info",
  // creation
  新建自由页面: "New free page",
  "方案不能带文件，请先移除文件": "A proposal can't take files. Remove the files first.",
  // studio: chat, lock, turn progress
  "说一句要做什么页面，比如「做一个新品发布活动页，蓝色调」。可以拖入文件和图片。": "Say what page you want, like “a launch event page in blue”. You can drop in files and images.",
  "这个页面你只能查看。": "You can only view this page.",
  "描述你要的页面，可以拖入文件或图片…": "Describe the page you want, or drop in files or images…",
  "用上这些文件，更新这个页面": "Use these files to update this page",
  "根据这些文件做一个页面": "Make a page from these files",
  "{name} 正在让 AI 修改": "{name} is having the AI edit this page",
  "有人正在让 AI 修改": "Someone is having the AI edit this page",
  "你正在另一个窗口让 AI 修改": "You are having the AI edit this page in another window",
  "正在写页面…": "Writing the page…",
  "正在写页面…已写 {n} 字": "Writing the page… {n} characters so far",
  "生成了 {n} 张图": "{n} images generated",
  "生成了 {n} 张图，还有 {m} 张没生成，可以说'补上剩下的图'": "{n} images generated, {m} not yet. Say 'add the remaining images' to fill them in.",
  "正在保存…": "Saving…",
  "删除后无法恢复，对外链接也会失效。确定删除这个页面？": "This can't be undone, and the public link stops working. Delete this page?",
  "回退失败，请重试": "Restore failed, please try again",
  // publish and analytics
  打开链接时需要输入: "Required to open the link",
  "让链接立即失效。": "Turn the link off now.",
  "确定让这个链接失效？拿到链接的人将无法再打开。": "Turn this link off? People who have it will no longer be able to open it.",
  发布后这里会显示谁看了: "Once published, who viewed it shows here",
  "每次打开、看了多久、往下看到哪里。": "Each open, how long it was read, and how far down.",
  总停留: "Total time",
  最深滚动: "Deepest scroll",
  未留邮箱: "No email left",
  // server messages from the page turn, the lock and the page actions
  "{name} 正在让 AI 修改，请稍等": "{name} is having the AI edit this page. Please wait.",
  "这个页面正在修改中，请稍等": "Someone is editing this page. Please wait.",
  "AI 没有写出完整的页面，请再试一次": "The AI did not write a complete page. Please try again.",
  模型拒绝了这次请求: "The model refused this request",
  没有保存: "Not saved",
  "页面在这期间有了新版本，请再试一次": "The page got a new version meanwhile. Please try again.",
  "页面已更新。": "The page is updated.",
  部门不存在: "Department not found",
  版本不存在: "Version not found",
};
