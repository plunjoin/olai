// English translations, keyed by the Simplified Chinese source string.
// Scope: chat and media creation workspaces, asset cards, audio and global players.
// Shared wording lives in web/shared/i18n and is overridden below.

import shared from '@shared/i18n/en/create';

const local: Record<string, string> = {
  '新对话': "New conversation",
  '描述想修改的地方，如：把光线换成黄昏…': "Describe the changes, e.g. make the light golden hour…",
  '继续描述将修改第 {n} 版视频': "Keep describing to revise version {n} of this video",
  '修改视频': "Revise video",
  '继续描述将修改第 {n} 版图像': "Keep describing to revise version {n} of this image",
  '修改图像': "Revise image",
  '生成数量': "Images",
  '生成 {n} 张': "Generate {n}",
  '正在生成图片': "Generating image",
  '歌词已手动校对': "Timing checked manually",
  '手动校对': "Manual timing",
  '保存校对': "Save timing",
  '撤销': "Undo",
  '重做': "Redo",
  '已手动校对 · 可试听检查': "Manually timed · listen to check",
  '手动校对：播放音频，唱到某句时点「打点」或按 T。': "Manual timing: play the audio, then tap “Stamp” or press T as each line begins.",
  '试听': "Preview",
  '打点': "Stamp",
  '把这一句的起始时间对齐到当前播放位置（快捷键 T）': "Set this line’s start to the current playback position (shortcut T)",
  '第 {index} / {total} 句': "Line {index} of {total}",
  '整体偏移': "Shift all",
  '联动后续': "Lock-follow",
  '开启后，微调这一句会同时平移它后面的所有句子（快捷键 L）': "When on, nudging this line also shifts every line after it (shortcut L)",
  '点击输入精确时间': "Click to type an exact time",
  '输入这一句的起始时间': "Enter this line’s start time",
  '点击选中这一句，双击试听': "Click to select this line, double-click to preview",
  '点击选中这一句，双击编辑文字': "Click to select this line, double-click to edit its text",
  '编辑这一句歌词': "Edit this lyric line",
  '编辑这一句文字': "Edit this line’s text",
  '改词': "Edit text",
  '波形校对': "Waveform timing",
  '正在解析波形…': "Building waveform…",
  '波形暂不可用，仍可用打点校对': "Waveform unavailable — stamping still works",
  '音频波形': "Audio waveform",
  '点击或拖动波形定位播放位置；竖线是该句的起点': "Click or drag the waveform to seek; each tick marks a line start",
  '歌词时间轴已保存，可试听检查。': "Lyric timing saved. Listen to check.",
  // Prompt optimizer
  '优化提示词': 'Optimize prompt',
  '正在优化…': 'Optimizing…',
  '优化失败，请重试。': 'Optimization failed. Please try again.',
  '优化后的提示词': 'Optimized prompt',
  '优化完成，可选择使用或放弃。': 'Optimization done. Use the result or discard it.',
  '使用优化结果': 'Use optimized prompt',
  '放弃': 'Discard',
  '优化类型无效。': 'Invalid optimization target.',
  '缺少需要优化的提示词。': 'There is no prompt to optimize.',
  '提示词优化请求过于频繁，请稍后再试。': 'Too many prompt optimization requests. Please try again later.',
  '提示词优化服务暂时无法完成请求，请稍后重试。': 'The prompt optimization service could not complete the request. Please try again later.',
};

export default { ...shared, ...local };
