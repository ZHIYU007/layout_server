// 端到端冒烟测试：用本机 Edge 走一遍主要流程并截图。
// 用法一：npm run e2e --prefix backend（脚本自己起一个临时后端实例，不碰正式数据）
// 用法二：先启动一个测试用的后端实例，再运行 node e2e/smoke.mjs
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const NEW_PASSWORD = 'E2e@654321';
const OUT = path.resolve(import.meta.dirname, 'shots');

/** 走一遍主要流程，返回 0 表示全部通过 */
export async function runSmoke(options = {}) {
  const BASE = options.base ?? process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8100';
  const ADMIN_PASSWORD =
    options.adminPassword ?? process.env.E2E_ADMIN_PASSWORD ?? 'E2e@123456';
  mkdirSync(OUT, { recursive: true });

  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
  });
  const page = await context.newPage();

  const problems = [];
  page.on('pageerror', (error) => problems.push(`页面异常：${error.stack ?? error.message}`));
  page.on('console', (msg) => {
    // 资源加载失败会在 response 监听里带地址记录，这里只留脚本错误
    if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) {
      problems.push(`控制台错误：${msg.text()}`);
    }
  });
  page.on('response', (res) => {
    if (res.status() < 400) return;
    const url = res.url();
    // 未登录时检查登录状态、登录时密码输错，都会返回 401，属于正常情况
    const expected401 =
      res.status() === 401 && (url.endsWith('/api/auth/me') || url.endsWith('/api/auth/login'));
    if (!expected401) problems.push(`接口 ${res.status()}：${url}`);
  });

  const shot = (name) =>
    page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
  const visible = (text, timeout = 10000) =>
    page.getByText(text, { exact: false }).first().waitFor({ state: 'visible', timeout });
  // 按按钮文字匹配。Ant Design 会把两个汉字中间插一个空格（"登录"渲染成"登 录"），带图标的按钮
  // 可访问名称里还会带上图标名，所以不用 getByRole 的 name，而是按文字内容过滤。
  const buttonWithText = (scope, name) =>
    scope
      .locator('button')
      .filter({ hasText: new RegExp(`^\\s*${name.split('').join('\\s*')}\\s*$`) });
  const clickButton = (name) => buttonWithText(page, name).click();
  // 弹窗里的按钮：页面上可能有同名的按钮（比如环节卡片和弹窗里都有「退回」），
  // 关闭后的弹窗内容还留在页面上，所以只取当前可见的弹窗
  const clickModalButton = (name) =>
    buttonWithText(page.locator('.ant-modal:visible .ant-modal-content'), name).click();
  const chooseOption = async (fieldId, optionText) => {
    await page.locator(`#${fieldId}`).click();
    // 只在当前展开的下拉里找选项：上一个下拉收起时，它的选项还在页面上并且在移动
    const option = page
      .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option')
      .filter({ hasText: optionText })
      .first();
    await option.waitFor({ state: 'visible' });
    // 下拉展开有动画，等它停稳再点
    await page.waitForTimeout(300);
    await option.click();
  };
  // 向输入框派发一次带图片的粘贴事件，等同于用户按 Ctrl+V 粘贴截图。
  // 同一订单里内容相同的文件会被判为重复，所以每次画的内容不一样。
  const pasteImage = async (textareaSelector, { text = 'U3 封装', color = '#1677ff' } = {}) => {
    await page.evaluate(
      async ({ selector, label, fill }) => {
        const canvas = document.createElement('canvas');
        canvas.width = 160;
        canvas.height = 90;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = fill;
        ctx.fillRect(0, 0, 160, 90);
        ctx.fillStyle = '#fff';
        ctx.font = '18px sans-serif';
        ctx.fillText(label, 36, 52);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        const file = new File([blob], 'image.png', { type: 'image/png' });
        const data = new DataTransfer();
        data.items.add(file);
        const textarea = document.querySelector(selector);
        textarea.focus();
        textarea.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        );
      },
      { selector: textareaSelector, label: text, fill: color },
    );
  };
  // 粘贴后出现在输入框下方的截图。页面上可能有多个弹窗，要按输入框定位
  const pastedShot = (textareaSelector) =>
    page
      .locator(textareaSelector)
      .locator('xpath=following-sibling::div[1]//img[starts-with(@alt, "截图-")]');
  const tag = (text) => page.locator('.ant-tag').filter({ hasText: new RegExp(`^${text}$`) });

  const steps = [];
  const step = async (name, fn) => {
    try {
      await fn();
      steps.push(`✓ ${name}`);
    } catch (error) {
      steps.push(`✗ ${name}：\n${String(error.message).split('\n').slice(0, 14).join('\n')}`);
      await shot(`fail-${steps.length}`);
      throw error;
    }
  };

  try {
    await step('打开登录页', async () => {
      await page.goto(`${BASE}/login`);
      await visible('PCB 设计外包订单管理');
      await shot('01-login');
    });

    await step('首次登录强制改密', async () => {
      await page.getByPlaceholder('用户名').fill('admin');
      await page.getByPlaceholder('密码').fill(ADMIN_PASSWORD);
      await clickButton('登录');
      await page.waitForURL('**/change-password');
      await visible('首次登录请先修改初始密码');
      await shot('02-change-password');
      await page.getByLabel('原密码').fill(ADMIN_PASSWORD);
      await page.getByLabel('新密码', { exact: true }).fill(NEW_PASSWORD);
      await page.getByLabel('确认新密码').fill(NEW_PASSWORD);
      await clickButton('保存');
      await page.waitForURL('**/orders');
      await visible('新建订单');
      await shot('03-orders-empty');
    });

    await step('新建客户', async () => {
      await page.getByRole('menuitem', { name: '客户' }).click();
      await page.waitForURL('**/customers');
      await clickButton('新建客户');
      await page.getByPlaceholder('公司全称').fill('某某科技');
      await clickButton('创建');
      await visible('某某科技');
      await shot('04-customers');
    });

    await step('新增设计公司', async () => {
      await page.getByRole('menuitem', { name: '设计公司' }).click();
      await page.waitForURL('**/vendors');
      await clickButton('新增设计公司');
      await page.getByLabel('名称', { exact: true }).fill('某某设计');
      await clickButton('创建');
      await visible('某某设计');
    });

    await step('新建订单并提交', async () => {
      await page.getByRole('menuitem', { name: '订单' }).click();
      await page.waitForURL('**/orders');
      await clickButton('新建订单');
      await page.waitForURL('**/orders/new');
      await chooseOption('customerId', '某某科技');
      await page.getByPlaceholder('如：电机驱动', { exact: true }).fill('电机驱动');
      await page.getByPlaceholder('如：电机驱动板 V2', { exact: true }).fill('电机驱动板');
      await page.locator('#promisedDate').click();
      await page.keyboard.type('2026-12-31');
      await page.keyboard.press('Enter');
      await clickButton('保存并提交');
      await page.waitForURL(/\/orders\/\d+$/);
      await visible('待派单');
      await shot('05-order-detail');
    });

    await step('派单', async () => {
      await clickButton('派单');
      await chooseOption('vendorId', '某某设计');
      await chooseOption('pmOwnerId', '系统管理员');
      await chooseOption('reviewerId', '系统管理员');
      await clickButton('确认派单');
      await tag('进行中').first().waitFor({ state: 'visible' });
      await shot('06-assigned');
    });

    await step('环节 ① 开始并上传交付物后提交', async () => {
      await clickButton('开始');
      await visible('提交审核');
      // 没上传交付物时提交按钮不可用
      if (await buttonWithText(page, '提交审核').isEnabled()) {
        throw new Error('未上传交付物时提交按钮应当不可用');
      }
      await page.locator('input[type="file"]').first().setInputFiles({
        name: '原理图.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4 e2e'),
      });
      await visible('原理图.pdf');
      await page.getByPlaceholder('提交说明（选填）').fill('客户已提供定稿原理图');
      await shot('07-uploaded');
      await clickButton('提交审核');
      await tag('待审核').first().waitFor({ state: 'visible' });
    });

    await step('退回：在意见里直接粘贴截图', async () => {
      await clickButton('退回');
      await page.getByPlaceholder('意见内容').fill('U3 封装与 datasheet 不一致');
      await pasteImage('.ant-modal textarea[placeholder="意见内容"]');
      await pastedShot('.ant-modal textarea[placeholder="意见内容"]').waitFor({ state: 'visible' });
      await chooseOption('reject_reasonCategory', '设计错误');
      await shot('08-reject-paste');
      await clickModalButton('退回');
      await tag('整改中').first().waitFor({ state: 'visible' });
      await visible('U3 封装与 datasheet 不一致');
      // 意见下方能看到刚才粘贴的截图
      await page.locator('img[alt^="截图-"]').first().waitFor({ state: 'visible' });
      await shot('09-rework');
    });

    await step('填写整改说明，上传新版本后重新提交', async () => {
      await page.getByText('填写整改', { exact: true }).first().click();
      await page.locator('.ant-modal-content #resolutionNote').fill('已更换为 QFN-48 封装');
      await clickModalButton('保存');
      await visible('已整改');
      await page.locator('input[type="file"]').first().setInputFiles({
        name: '原理图.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4 e2e v2'),
      });
      await visible('v2');
      await clickButton('重新提交');
      await tag('待审核').first().waitFor({ state: 'visible' });
    });

    await step('关闭意见后审核通过，代录客户确认并粘贴凭证', async () => {
      await page.getByText('关闭', { exact: true }).first().click();
      await visible('已关闭');
      await page.getByPlaceholder(/审核说明/).fill('封装齐全，可以开始布局');
      await clickButton('通过');
      await tag('待客户确认').first().waitFor({ state: 'visible' });
      await clickButton('代录客户确认');
      await page.getByPlaceholder('如：张工').fill('张工');
      // 默认渠道是邮件，必须有凭证
      await pasteImage('#confirm_comment', { text: '邮件确认', color: '#52c41a' });
      await pastedShot('#confirm_comment').waitFor({ state: 'visible' });
      await shot('10-confirm-evidence');
      await clickModalButton('保存');
      await tag('已完成').first().waitFor({ state: 'visible' });
      await shot('11-confirmed');
    });

    await step('文件页签', async () => {
      await page.getByRole('tab', { name: '文件' }).click();
      await visible('订单资料');
      await visible('确认凭证');
      await shot('12-files');
    });

    await step('时间轴', async () => {
      await page.getByRole('tab', { name: '时间轴' }).click();
      await visible('创建订单');
      await shot('13-timeline');
    });
  } catch {
    // 失败信息已经记在 steps 里
  } finally {
    await browser.close();
  }

  console.log(steps.join('\n'));
  if (problems.length > 0) {
    console.log('\n发现的问题：');
    console.log([...new Set(problems)].join('\n'));
  }
  const failed = steps.some((line) => line.startsWith('✗'));
  return failed || problems.length > 0 ? 1 : 0;
}

// 直接运行本文件时，连接已经启动的测试后端
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await runSmoke());
}
