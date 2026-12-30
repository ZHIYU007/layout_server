// 端到端冒烟测试：用本机 Edge 走一遍主要流程并截图。
// 用法一：npm run e2e --prefix backend（脚本自己起一个临时后端实例，不碰正式数据）
// 用法二：先启动一个测试用的后端实例，再运行 node e2e/smoke.mjs
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const NEW_PASSWORD = 'E2e@654321';
const DESIGNER_PASSWORD = 'Design@123456';
const DESIGNER_NEW_PASSWORD = 'Design@654321';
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
  // 气泡确认框里的按钮（如"恢复""彻底删除"），只取当前可见的那个气泡
  const clickPopconfirm = (name) =>
    page
      .locator('.ant-popover:visible button')
      .filter({ hasText: new RegExp(`^\\s*${name.split('').join('\\s*')}\\s*$`) })
      .click();
  const chooseOption = async (fieldId, optionText, { close = false } = {}) => {
    await page.locator(`#${fieldId}`).click();
    // 只在当前展开的下拉里找选项：上一个下拉收起时，它的选项还在页面上并且在移动
    const dropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)');
    const option = dropdown
      .locator('.ant-select-item-option')
      .filter({ hasText: optionText })
      .first();
    await option.waitFor({ state: 'visible' });
    // 下拉展开有动画，等它停稳再点
    await page.waitForTimeout(300);
    await option.click();
    if (close && (await dropdown.count()) > 0) {
      // 多选下拉选完不会自己收起，会盖住弹窗底部的按钮，点一下弹窗标题把它关掉
      await page.locator('.ant-modal:visible .ant-modal-title').click();
      await dropdown.first().waitFor({ state: 'hidden' });
    }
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

  const login = async (username, password) => {
    await page.getByPlaceholder('用户名').fill(username);
    await page.getByPlaceholder('密码').fill(password);
    await clickButton('登录');
  };
  const logout = async () => {
    await clickButton('退出');
    await page.waitForURL('**/login');
  };
  /** 从订单列表打开第一张订单 */
  const openOrder = async () => {
    await page.getByRole('menuitem', { name: '订单' }).click();
    await page.waitForURL('**/orders');
    await page.locator('a', { hasText: /^SO-/ }).first().click();
    await page.waitForURL(/\/orders\/\d+$/);
  };
  /** 在步骤条上选中某个环节 */
  const selectStage = async (seq) => {
    await page.locator('.ant-steps-item-title').filter({ hasText: `${seq}. ` }).first().click();
  };
  /**
   * 环节提交区的交付物上传框。文件页签打开过后页面上有多个文件输入框，
   * 所以按提交卡片的标题（"提交审核"或"重新提交"）限定范围
   */
  const deliverableInput = (cardTitle) =>
    page
      .locator('.ant-card')
      .filter({ has: page.locator('.ant-card-head-title', { hasText: cardTitle }) })
      .locator('input[type="file"]')
      .first();
  const expectMissing = async (locator, message) => {
    if ((await locator.count()) > 0) throw new Error(message);
  };

  const steps = [];
  /** 第一张订单的订单号，新建改版订单时要关联它 */
  let orderNo = '';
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
      await visible('PCB订单管理系统');
      await shot('01-login');
    });

    await step('首次登录强制改密', async () => {
      await login('admin', ADMIN_PASSWORD);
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

    await step('新建设计师账号', async () => {
      await page.getByRole('menuitem', { name: '用户' }).click();
      await page.waitForURL('**/users');
      await clickButton('新建用户');
      await page.getByPlaceholder('登录用的账号').fill('designer01');
      await page.locator('#realName').fill('王设计');
      await page.locator('#password').fill(DESIGNER_PASSWORD);
      await chooseOption('roles', '设计师', { close: true });
      await clickButton('创建');
      await visible('王设计');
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
      // 新建时就可以选文件，保存订单时一并上传为订单资料
      await page.locator('input[type="file"]').first().setInputFiles({
        name: '需求说明.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4 requirement'),
      });
      await visible('需求说明.pdf');
      await clickButton('保存并提交');
      await page.waitForURL(/\/orders\/\d+$/);
      orderNo = (await page.locator('h2.page-title').innerText()).split(' · ')[0].trim();
      await visible('待派单');
      await shot('05-order-detail');
    });

    await step('派单', async () => {
      await clickButton('派单');
      await chooseOption('designerId', '王设计');
      await chooseOption('pmOwnerId', '系统管理员');
      await chooseOption('reviewerId', '系统管理员');
      await clickButton('确认派单');
      await tag('进行中').first().waitFor({ state: 'visible' });
      await shot('06-assigned');
    });

    await step('环节 1 开始并上传交付物后提交', async () => {
      await clickButton('开始');
      await visible('提交审核');
      // 没上传交付物时提交按钮不可用
      if (await buttonWithText(page, '提交审核').isEnabled()) {
        throw new Error('未上传交付物时提交按钮应当不可用');
      }
      await page.locator('input[type="file"]').first().setInputFiles({
        name: '输入核对表.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: Buffer.from('xlsx e2e'),
      });
      await visible('输入核对表.xlsx');
      await page.getByPlaceholder('提交说明（选填）').fill('输入资料已核对');
      await shot('07-uploaded');
      await clickButton('提交审核');
      await tag('待审核').first().waitFor({ state: 'visible' });
    });

    await step('环节 1 审核通过（说明里粘贴截图）', async () => {
      await page.getByPlaceholder(/审核说明/).fill('输入资料齐全，可以开始布局');
      // 审核说明里可以直接粘贴截图，通过后显示在这条审核记录下面
      await pasteImage('textarea[placeholder*="审核说明"]', { text: '审核截图', color: '#fa8c16' });
      await pastedShot('textarea[placeholder*="审核说明"]').waitFor({ state: 'visible' });
      await shot('08-review-screenshot');
      await clickButton('通过');
      // 没有缺项，不需要客户确认
      await tag('已完成').first().waitFor({ state: 'visible' });
      await page.getByText('截图：', { exact: true }).waitFor({ state: 'visible' });
      await shot('09-approved');
    });

    await step('设计师登录：只看得到自己的订单，看不到客户，填写设计公司', async () => {
      await logout();
      await login('designer01', DESIGNER_PASSWORD);
      await page.waitForURL('**/change-password');
      await page.getByLabel('原密码').fill(DESIGNER_PASSWORD);
      await page.getByLabel('新密码', { exact: true }).fill(DESIGNER_NEW_PASSWORD);
      await page.getByLabel('确认新密码').fill(DESIGNER_NEW_PASSWORD);
      await clickButton('保存');
      await page.waitForURL('**/orders');

      await expectMissing(
        page.getByRole('columnheader', { name: '客户' }),
        '设计师不应看到客户列',
      );
      await shot('13-designer-orders');

      await openOrder();
      await expectMissing(page.getByText('客户', { exact: true }), '设计师不应看到客户信息');
      await expectMissing(page.getByText('销售', { exact: true }), '设计师不应看到销售');
      await visible('王设计');
      await shot('14-designer-order');

      await clickButton('个人资料');
      await page.waitForURL('**/profile');
      await page.locator('#designerCompany').fill('某某设计工作室');
      await clickButton('保存');
      await visible('已保存');
      await shot('15-designer-profile');
    });

    await step('设计师开始并提交环节 2（布局完成确认）', async () => {
      await logout();
      await login('designer01', DESIGNER_NEW_PASSWORD);
      await page.waitForURL('**/orders');
      await openOrder();
      await selectStage(2);
      await clickButton('开始');
      await visible('提交审核');
      await page.locator('input[type="file"]').first().setInputFiles({
        name: '布局图.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4 placement'),
      });
      await visible('布局图.pdf');
      await clickButton('提交审核');
      await tag('待审核').first().waitFor({ state: 'visible' });
      await shot('16-designer-submitted');
    });

    await step('管理员退回环节 2：在意见里粘贴截图，必须给设计师说明', async () => {
      await logout();
      await login('admin', NEW_PASSWORD);
      await page.waitForURL('**/orders');
      await openOrder();
      await selectStage(2);
      await clickButton('退回');
      await page.getByPlaceholder('意见内容').fill('电源模块离接口太远');
      await pasteImage('.ant-modal textarea[placeholder="意见内容"]', {
        text: '布局问题',
        color: '#eb2f96',
      });
      await pastedShot('.ant-modal textarea[placeholder="意见内容"]').waitFor({ state: 'visible' });
      await chooseOption('reject_reasonCategory', '设计错误');
      // 不填说明不能退回
      await clickModalButton('退回');
      await visible('请填写给设计师的说明');
      await page.locator('#reject_designerNote').fill('电源模块请移到板边');
      await clickModalButton('退回');
      await tag('整改中').first().waitFor({ state: 'visible' });
      await visible('电源模块离接口太远');
      // 意见下方能看到刚才粘贴的截图
      await page.locator('img[alt^="截图-"]').first().waitFor({ state: 'visible' });
      await shot('17-stage3-rejected');
    });

    await step('设计师填写整改说明并重新提交', async () => {
      await logout();
      await login('designer01', DESIGNER_NEW_PASSWORD);
      await page.waitForURL('**/orders');
      await openOrder();
      await selectStage(2);
      await visible('给设计师的说明');
      await page.getByText('填写整改', { exact: true }).first().click();
      await page.locator('.ant-modal-content #resolutionNote').fill('已移到板边');
      await clickModalButton('保存');
      await visible('已整改');
      await page.locator('input[type="file"]').first().setInputFiles({
        name: '布局图.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4 placement v2'),
      });
      await visible('v2');
      await clickButton('重新提交');
      await tag('待审核').first().waitFor({ state: 'visible' });
      await shot('18-designer-resubmitted');
    });

    await step('管理员关闭意见、审核通过、代录客户确认', async () => {
      await logout();
      await login('admin', NEW_PASSWORD);
      await page.waitForURL('**/orders');
      await openOrder();
      await selectStage(2);
      await page.getByText('关闭', { exact: true }).first().click();
      await visible('已关闭');
      await clickButton('通过');
      await tag('待客户确认').first().waitFor({ state: 'visible' });
      await clickButton('代录客户确认');
      await page.getByPlaceholder('如：张工').fill('张工');
      // 同一订单里内容相同的文件会被判为重复，这里画的内容和前面的截图都不一样
      await pasteImage('#confirm_comment', { text: '邮件确认', color: '#52c41a' });
      await pastedShot('#confirm_comment').waitFor({ state: 'visible' });
      await clickModalButton('保存');
      await tag('已完成').first().waitFor({ state: 'visible' });
      await shot('19-stage3-confirmed');
    });

    await step('文件页签', async () => {
      await page.getByRole('tab', { name: '文件' }).click();
      await visible('订单资料');
      // 新建订单时选的文件已经上传到这里
      await visible('需求说明.pdf');
      await visible('确认凭证');
      await shot('20-files');
    });

    await step('时间轴', async () => {
      await page.getByRole('tab', { name: '时间轴' }).click();
      await visible('创建订单');
      await shot('21-timeline');
    });

    await step('登记变更：环节 1 回到整改中，出现延期提醒', async () => {
      await page.getByRole('tab', { name: /变更/ }).click();
      await clickButton('登记变更');
      await chooseOption('type', '原理图变更');
      await page.locator('#description').fill('原理图升版 B，U3 换成 QFN-48');
      await page
        .locator('.ant-modal:visible .ant-checkbox-wrapper')
        .filter({ hasText: '1. Layout 前数据确认' })
        .click();
      await page.locator('#newPromisedDate').click();
      await page.keyboard.type('2027-01-15');
      await page.keyboard.press('Enter');
      await shot('22-change-modal');
      await clickModalButton('确认登记');
      // 订单顶部出现延期提醒
      await visible('项变更未完成返工');
      await visible('2027-01-15');
      await page.getByRole('tab', { name: '进度与审核' }).click();
      await selectStage(1);
      await tag('整改中').first().waitFor({ state: 'visible' });
      await visible('按变更 #1 调整');
      await shot('23-change-reopened');
    });

    await step('变更返工完成：整改、重新提交、审核通过，提醒消失', async () => {
      await page.getByText('填写整改', { exact: true }).first().click();
      await page.locator('.ant-modal-content #resolutionNote').fill('已按新原理图调整');
      await clickModalButton('保存');
      await visible('已整改');
      // 文件页签已经打开过，页面上有多个文件输入框，这里只认环节提交区的上传框
      await deliverableInput('重新提交').setInputFiles({
        name: '输入核对表.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: Buffer.from('xlsx e2e rev B'),
      });
      await visible('v2');
      await clickButton('重新提交');
      await tag('待审核').first().waitFor({ state: 'visible' });
      // 通过前所有意见都要关闭
      await page.getByText('关闭', { exact: true }).first().click();
      await visible('已关闭');
      await clickButton('通过');
      await tag('已完成').first().waitFor({ state: 'visible' });
      // 变更完成，提醒消失
      await page.getByText('项变更未完成返工').first().waitFor({ state: 'hidden' });
      await shot('24-change-done');
    });

    await step('设计师完成环节 3（布线完成确认）', async () => {
      await logout();
      await login('designer01', DESIGNER_NEW_PASSWORD);
      await page.waitForURL('**/orders');
      await openOrder();
      await selectStage(3);
      await clickButton('开始');
      await visible('提交审核');
      await deliverableInput('提交审核').setInputFiles({
        name: '布线图.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4 routing'),
      });
      await visible('布线图.pdf');
      await clickButton('提交审核');
      await tag('待审核').first().waitFor({ state: 'visible' });
      await shot('25-routing-submitted');
    });

    await step('管理员审核环节 3，完成环节 4，订单完成', async () => {
      await logout();
      await login('admin', NEW_PASSWORD);
      await page.waitForURL('**/orders');
      await openOrder();
      await selectStage(3);
      await clickButton('通过');
      // 订单没勾"布线需客户确认"，审核通过即完成
      await tag('已完成').first().waitFor({ state: 'visible' });

      await selectStage(4);
      await clickButton('开始');
      await visible('提交审核');
      await deliverableInput('提交审核').setInputFiles({
        name: '交付包.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from('PK e2e delivery'),
      });
      await visible('交付包.zip');
      await clickButton('提交审核');
      await tag('待审核').first().waitFor({ state: 'visible' });
      await clickButton('通过');
      await tag('待客户确认').first().waitFor({ state: 'visible' });
      await clickButton('代录客户确认');
      await page.getByPlaceholder('如：张工').fill('张工');
      await pasteImage('#confirm_comment', { text: '邮件确认 2', color: '#722ed1' });
      await pastedShot('#confirm_comment').waitFor({ state: 'visible' });
      await clickModalButton('保存');
      await tag('已完成').first().waitFor({ state: 'visible' });
      await shot('26-order-completed');
    });

    await step('新建改版订单：关联原订单，带出基本信息并复制文件', async () => {
      await page.getByRole('menuitem', { name: '订单' }).click();
      await page.waitForURL('**/orders');
      await clickButton('新建订单');
      await page.waitForURL('**/orders/new');
      await chooseOption('customerId', '某某科技');
      await chooseOption('relatedOrderId', orderNo);
      // 选中原订单后自动带出基本信息
      await page.waitForFunction(
        () => document.querySelector('#projectName')?.value === '电机驱动',
        null,
        { timeout: 10000 },
      );
      await page.locator('#promisedDate').click();
      await page.keyboard.type('2027-02-28');
      await page.keyboard.press('Enter');
      await clickButton('保存草稿');
      await page.waitForURL(/\/orders\/\d+$/);
      await visible(`改版自 ${orderNo}`);
      await page.getByRole('tab', { name: '文件' }).click();
      // 原订单的最新文件已复制为新订单的输入资料
      await visible('输入核对表.xlsx');
      await visible('布局图.pdf');
      await visible('布线图.pdf');
      await shot('27-related-order');
    });

    await step('回收站：取消的订单从列表消失，可恢复，也可彻底删除', async () => {
      const revisionNo = (await page.locator('h2.page-title').innerText()).split(' · ')[0].trim();

      await clickButton('取消订单');
      await page.locator('.ant-modal:visible textarea').fill('客户暂停项目');
      await clickModalButton('确认取消');
      await visible('订单已取消');
      await page.locator('.ant-modal:visible').waitFor({ state: 'hidden' });
      await shot('28-cancelled');

      // 订单列表里不再有它
      await page.getByRole('menuitem', { name: '订单' }).click();
      await page.waitForURL('**/orders');
      await expectMissing(
        page.locator('a', { hasText: revisionNo }),
        '已取消的订单不应出现在订单列表',
      );

      // 回收站里能看到，带取消原因
      await page.getByRole('menuitem', { name: '回收站' }).click();
      await page.waitForURL('**/orders/trash');
      await visible(revisionNo);
      await visible('客户暂停项目');
      await shot('29-trash');

      // 恢复：订单回到列表，回收站里不再有它
      await clickButton('恢复');
      await clickPopconfirm('恢复');
      await visible('订单已恢复');
      await expectMissing(
        page.locator('a', { hasText: revisionNo }),
        '恢复后的订单不应留在回收站',
      );
      await page.getByRole('menuitem', { name: '订单' }).click();
      await page.waitForURL('**/orders');
      await visible(revisionNo);

      // 再取消一次，这次彻底删除
      await page.locator('a', { hasText: revisionNo }).first().click();
      await page.waitForURL(/\/orders\/\d+$/);
      await clickButton('取消订单');
      await page.locator('.ant-modal:visible textarea').fill('客户取消项目');
      await clickModalButton('确认取消');
      await visible('订单已取消');
      await page.getByRole('menuitem', { name: '回收站' }).click();
      await page.waitForURL('**/orders/trash');
      await visible(revisionNo);
      await clickButton('彻底删除');
      await clickPopconfirm('彻底删除');
      await visible('订单已彻底删除');
      await expectMissing(
        page.locator('a', { hasText: revisionNo }),
        '彻底删除的订单不应留在回收站',
      );
      await shot('30-trash-purged');
    });

    await step('退出登录后回到登录页，受保护页面不能再访问', async () => {
      await logout();
      await page.getByPlaceholder('用户名').waitFor({ state: 'visible' });
      await shot('22-logged-out');
      // 直接访问受保护页面会被送回登录页
      await page.goto(`${BASE}/orders`);
      await page.waitForURL('**/login');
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
