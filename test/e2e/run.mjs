// Drives the built app in real Chrome. Run with: npm run test:e2e
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { PDFDocument } from 'pdf-lib';
import { Microsoft } from './microsoft.mjs';
import { startServer } from './server.mjs';

const FOLDER = 'ניהול/הנהלת חשבונות/חשבוניות לטיפול';
const SHOTS = 'test/e2e/screenshots';
await mkdir(SHOTS, { recursive: true });
const { server, url } = await startServer();

const pdfFile = (name, text = name) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.from(`%PDF-1.4 ${text}`),
});

async function openApp(options = {}) {
  const microsoft = new Microsoft();
  if (options.upn) microsoft.upn = options.upn;
  if (options.tokenLifetime) microsoft.tokenLifetime = options.tokenLifetime;
  // A real profile on disk, so that closing and reopening Chrome can be tested.
  const profile = await mkdtemp(join(tmpdir(), 'moninvoice-'));
  const launch = async () => {
    const context = await chromium.launchPersistentContext(profile, {
      channel: 'chrome',
      viewport: { width: 1100, height: 850 },
      ...options.context,
    });
    await microsoft.attach(context);
    context.on('page', (page) => {
      page.on('pageerror', (error) => problems.push(String(error)));
      page.on('console', (message) => {
        if (/Content.Security.Policy/i.test(message.text())) problems.push(message.text());
      });
    });
    return context;
  };
  const problems = [];
  const app = { microsoft, problems, launch, context: await launch() };
  app.page = await app.context.newPage();
  await app.page.goto(url);
  if (!options.signedOut) await signIn(app.page);
  return app;
}

async function signIn(page) {
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText(/Choose file|No access|Upload \d/).first().waitFor();
}

const upload = (page) => page.getByRole('button', { name: /^Upload( \(\d\))?$/ }).click();
const status = (page, text) => page.locator('.uploads .status', { hasText: text });

async function choose(page, files) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose file' }).click();
  await (await chooser).setFiles(files);
}

/** A real browser drag, unlike a synthetic drop event. */
async function drag(page, files) {
  const session = await page.context().newCDPSession(page);
  const items = files.length ? [] : [{ mimeType: 'text/uri-list', data: 'https://mail.example/1' }];
  const box = await page.locator('.drop-zone').boundingBox();
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await session.send('Input.dispatchDragEvent', {
      type,
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      data: { items, files, dragOperationsMask: 1 },
    });
  }
}

async function until(check, what) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`Timed out: ${what}`);
}

async function share(page, { files = [], text = '' }) {
  await page.goto(`${url}__share.html`);
  await page.setInputFiles('[name=files]', files);
  await page.fill('[name=text]', text);
  await page.getByRole('button', { name: 'Share' }).click();
}

/** A photo as the camera would deliver it. */
async function photo(page, width, height, color) {
  const data = await page.evaluate(
    ([w, h, c]) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
      const context = canvas.getContext('2d');
      context.fillStyle = c;
      context.fillRect(0, 0, w, h);
      return canvas.toDataURL('image/jpeg').split(',')[1];
    },
    [width, height, color],
  );
  return { name: 'image.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') };
}

const tests = {
  async 'sign-in uses PKCE and only the two scopes; picker upload creates the folder'() {
    const app = await openApp();
    const { page, microsoft } = app;
    await choose(page, [pdfFile('חשבונית בזק.pdf')]);
    assert.equal(await page.getByPlaceholder('Vendor / note (optional)').count(), 0);
    await page.getByRole('button', { name: 'Add details' }).click();
    await page.getByPlaceholder('Vendor / note (optional)').fill('דצמבר');
    await page.screenshot({ path: `${SHOTS}/review.png` });
    await upload(page);
    await status(page, '✓ uploaded').waitFor();
    assert.equal(await page.locator('#toast').textContent(), 'Invoice saved ✓');
    assert.equal(microsoft.files[0].folder, FOLDER);
    assert.match(microsoft.files[0].name, /^\d{4}-\d\d-\d\d_\d{4}_upload_חשבונית בזק_דצמבר\.pdf$/);
    assert.equal(microsoft.files[0].content.toString(), '%PDF-1.4 חשבונית בזק.pdf');
    const extra = [...microsoft.scopes].filter((s) => !['openid', 'profile', 'offline_access'].includes(s));
    assert.deepEqual(extra.sort(), ['Files.ReadWrite', 'User.Read']);
    return app;
  },

  async 'drag and drop takes several files and refuses other types'() {
    const app = await openApp();
    const { page, microsoft } = app;
    const data = await page.evaluateHandle(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['one'], 'one.pdf', { type: 'application/pdf' }));
      transfer.items.add(new File(['two'], 'two.png', { type: 'image/png' }));
      transfer.items.add(new File(['x'], 'contract.docx', { type: 'application/msword' }));
      return transfer;
    });
    await page.locator('.drop-zone').dispatchEvent('drop', { dataTransfer: data });
    await page.getByText('Not saved. MonInvoice only takes').waitFor();
    await page.getByText('contract.docx').waitFor();
    await page.getByRole('button', { name: 'OK' }).click();
    await upload(page);
    await until(() => microsoft.files.length === 2, 'two uploads');
    await status(page, '✓ uploaded').nth(1).waitFor();
    await page.screenshot({ path: `${SHOTS}/desktop.png` });
    return app;
  },

  async 'dragging works on a touchscreen laptop, and a drag without a file is explained'() {
    // Touch as the main pointer, with a mouse also present.
    const hybrid =
      'primaryPointerType=2,availablePointerTypes=6,primaryHoverType=1,availableHoverTypes=3';
    const app = await openApp({ context: { args: [`--blink-settings=${hybrid}`] } });
    const { page, microsoft } = app;
    assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true);
    await page.locator('.drop-zone').waitFor();
    await drag(page, []);
    await page.getByText('did not pass on a file').waitFor();
    await page.getByRole('button', { name: 'OK' }).click();
    const file = join(await mkdtemp(join(tmpdir(), 'moninvoice-')), 'dragged.pdf');
    await writeFile(file, '%PDF-1.4 dragged');
    await drag(page, [file]);
    await page.getByRole('heading', { name: 'Upload 1 file' }).waitFor();
    await drag(page, [file]);
    await page.locator('#toast:popover-open', { hasText: 'Finish the open invoice first' }).waitFor();
    await upload(page);
    await status(page, '✓ uploaded').waitFor();
    assert.match(microsoft.files[0].name, /_upload_dragged\.pdf$/);
    return app;
  },

  async 'same name is renamed, same content asks first'() {
    const app = await openApp();
    const { page, microsoft } = app;
    await choose(page, [pdfFile('a.pdf', 'first')]);
    await upload(page);
    await status(page, '✓ uploaded').waitFor();
    await choose(page, [pdfFile('a.pdf', 'first')]);
    await upload(page);
    await page.getByText('Looks like this file was already uploaded – upload again?').waitFor();
    await page.getByRole('button', { name: 'Skip' }).click();
    await page.getByText('1 file skipped').waitFor();
    assert.equal(microsoft.files.length, 1);
    await choose(page, [pdfFile('a.pdf', 'first')]);
    await upload(page);
    await page.getByRole('button', { name: 'Upload again' }).click();
    await until(() => microsoft.files.length === 2, 'second upload');
    assert.notEqual(microsoft.files[0].name, microsoft.files[1].name);
    return app;
  },

  async 'three camera pages become one A4 PDF, and survive Chrome closing'() {
    const app = await openApp({
      context: { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true, colorScheme: 'dark' },
    });
    let { page } = app;
    const { microsoft } = app;
    assert.equal(await page.locator('.drop-zone').isVisible(), false);
    const shots = [
      await photo(page, 3000, 4000, '#c33'),
      await photo(page, 4000, 3000, '#3c3'),
      await photo(page, 900, 1200, '#33c'),
      await photo(page, 900, 1200, '#999'),
    ];
    const add = async (button, shot) => {
      const chooser = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: button }).click();
      await (await chooser).setFiles(shot);
    };
    await add('Snap invoice', shots[0]);
    await page.getByRole('heading', { name: '1 page' }).waitFor();
    await add('Add page', shots[1]);
    await page.getByRole('heading', { name: '2 pages' }).waitFor();

    await app.context.close();
    app.context = await app.launch();
    page = await app.context.newPage();
    await page.goto(url);
    await page.getByRole('heading', { name: '2 pages' }).waitFor();

    await add('Add page', shots[3]);
    await page.getByRole('heading', { name: '3 pages' }).waitFor();
    await page.getByRole('button', { name: 'Delete page 3' }).click();
    await page.getByRole('heading', { name: '2 pages' }).waitFor();
    await add('Add page', shots[2]);
    await page.getByRole('heading', { name: '3 pages' }).waitFor();
    await page.screenshot({ path: `${SHOTS}/camera.png` });
    await page.getByRole('button', { name: 'Save' }).click();
    await status(page, '✓ uploaded').waitFor();
    await page.screenshot({ path: `${SHOTS}/phone.png` });

    assert.equal(microsoft.files.length, 1);
    assert.match(microsoft.files[0].name, /_camera_photo\.pdf$/);
    const pdf = await PDFDocument.load(microsoft.files[0].content);
    const sizes = pdf.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]);
    assert.deepEqual(sizes, [[595, 842], [842, 595], [595, 842]]);
    const images = [...pdf.context.enumerateIndirectObjects()]
      .map(([, object]) => object.dict?.toString() ?? '')
      .filter((dict) => dict.includes('/Image'))
      .map((dict) => Number(/\/Width (\d+)/.exec(dict)[1]));
    assert.deepEqual(images, [1500, 2000, 900]);
    return app;
  },

  async 'a photo series becomes separate PDFs, without the deleted one, and survives a crash'() {
    const app = await openApp({
      context: {
        viewport: { width: 412, height: 915 },
        hasTouch: true,
        isMobile: true,
        args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
      },
    });
    const { page, microsoft } = app;
    await page.screenshot({ path: `${SHOTS}/phone-home.png` });
    const shutter = page.getByRole('button', { name: 'Take photo' });
    await page.getByRole('button', { name: 'Snap several' }).click();
    for (const count of ['1 invoice', '2 invoices', '3 invoices']) {
      await shutter.click();
      await page.getByText(count, { exact: true }).waitFor();
    }
    await page.screenshot({ path: `${SHOTS}/series.png` });
    await page.getByRole('button', { name: 'Delete invoice 2' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByText('2 invoices', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Add details' }).click();
    await page.getByPlaceholder('Vendor / note (optional)').fill('בזק');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByText('Details added to the last photo').waitFor();
    assert.equal(microsoft.files.length, 0, 'nothing goes out while it can be deleted');
    await page.getByRole('button', { name: 'Done' }).click();
    await status(page, '✓ uploaded').nth(1).waitFor();
    assert.equal(microsoft.files.length, 2);
    for (const file of microsoft.files) {
      assert.equal((await PDFDocument.load(file.content)).getPageCount(), 1);
    }

    assert.match(microsoft.files[0].name, /_camera_photo\.pdf$/);
    assert.match(microsoft.files[1].name, /_camera_photo_בזק\.pdf$/);

    await page.getByRole('button', { name: 'Snap several' }).click();
    await shutter.click();
    await page.getByText('1 invoice', { exact: true }).waitFor();
    await page.reload();
    await until(() => microsoft.files.length === 3, 'photo from the interrupted series');
    return app;
  },

  async 'without camera permission the series explains what to do'() {
    const app = await openApp({ context: { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true } });
    await app.page.getByRole('button', { name: 'Snap several' }).click();
    await app.page.getByText('The camera could not be opened').waitFor();
    await app.page.getByRole('button', { name: 'OK' }).click();
    await app.page.getByRole('button', { name: 'Snap several' }).waitFor();
    return app;
  },

  async 'share works with the app closed, without a tap, for files and links'() {
    const app = await openApp();
    const { microsoft } = app;
    await app.page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await app.context.close();
    app.context = await app.launch();
    const page = await app.context.newPage();
    await share(page, { files: [pdfFile('whatsapp.pdf')], text: 'https://example.com/invoice/7' });
    await page.getByRole('heading', { name: 'Upload 2 files' }).waitFor();
    await until(() => microsoft.files.length === 2, 'shared uploads');
    assert.match(microsoft.files[0].name, /_share_whatsapp\.pdf$/);
    assert.match(microsoft.files[1].name, /_share_link\.txt$/);
    assert.equal(microsoft.files[1].content.toString(), 'https://example.com/invoice/7\n');
    assert.equal(new URL(page.url()).search, '');
    assert.equal(microsoft.signIns, 1, 'stays signed in after Chrome is closed');
    return app;
  },

  async 'adding details to a share stops the countdown'() {
    const app = await openApp();
    const { page, microsoft } = app;
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await share(page, { files: [pdfFile('a.pdf')] });
    await page.getByRole('button', { name: 'Add details' }).click();
    await page.waitForTimeout(6000);
    assert.equal(microsoft.files.length, 0);
    await page.getByPlaceholder('Vendor / note (optional)').fill('ACME');
    await upload(page);
    await until(() => microsoft.files.length === 1, 'upload');
    assert.match(microsoft.files[0].name, /_share_a_ACME\.pdf$/);
    return app;
  },

  async 'a share before the first sign-in waits, then uploads'() {
    const app = await openApp({ signedOut: true });
    const { page, microsoft } = app;
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await share(page, { files: [pdfFile('early.pdf')] });
    await page.getByText('1 file saved on this device').waitFor();
    await signIn(page);
    await upload(page);
    await until(() => microsoft.files.length === 1, 'upload after sign-in');
    return app;
  },

  async 'offline: opens, queues, then uploads by itself'() {
    const app = await openApp();
    const { page, microsoft, context } = app;
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await context.setOffline(true);
    await page.reload();
    await page.getByText('You are offline').waitFor();
    await choose(page, [pdfFile('plane.pdf')]);
    await upload(page);
    await status(page, '⏳ waiting').waitFor();
    await page.reload();
    await status(page, '⏳ waiting').waitFor();
    assert.equal(microsoft.files.length, 0);
    await context.setOffline(false);
    await status(page, '✓ uploaded').waitFor();
    assert.equal(microsoft.files.length, 1);
    return app;
  },

  async 'failures keep the file: dropped connection, refusal, manual retry'() {
    const app = await openApp();
    const { page, microsoft } = app;
    microsoft.uploads = 'down';
    await choose(page, [pdfFile('a.pdf')]);
    await upload(page);
    await page.getByText("Couldn't reach OneDrive. Will retry.").waitFor();
    microsoft.uploads = 507;
    await page.getByRole('button', { name: 'Retry' }).click();
    await status(page, '✗ failed').waitFor();
    await page.getByText('OneDrive is full.').waitFor();
    microsoft.uploads = 'ok';
    await page.getByRole('button', { name: 'Retry' }).click();
    await status(page, '✓ uploaded').waitFor();
    assert.equal(microsoft.files.length, 1);
    return app;
  },

  async 'after 24 hours the sign-in renews by itself and the file still arrives'() {
    const app = await openApp({ tokenLifetime: 1 });
    const { page, microsoft } = app;
    microsoft.refreshTokenExpired = true;
    await choose(page, [pdfFile('later.pdf')]);
    await upload(page);
    await status(page, '✓ uploaded').waitFor();
    assert.equal(microsoft.signIns, 2);
    assert.equal(microsoft.files.length, 1);
    return app;
  },

  async 'other accounts get the no-access screen and nothing is uploaded'() {
    const app = await openApp({ upn: 'someone@vanishlaw.com' });
    const { page, microsoft } = app;
    await page.getByRole('heading', { name: 'No access' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Choose file' }).count(), 0);
    await page.screenshot({ path: `${SHOTS}/no-access.png` });
    microsoft.upn = 'niv@vanishlaw.com';
    await page.getByRole('button', { name: 'Use another account' }).click();
    await page.getByRole('button', { name: 'Choose file' }).waitFor();
    return app;
  },
};

let failed = 0;
const only = process.argv[2];
for (const [name, test] of Object.entries(tests)) {
  if (only && !name.includes(only)) continue;
  try {
    const { context, microsoft, problems } = await test();
    await context.close();
    assert.deepEqual(microsoft.unexpected, []);
    assert.deepEqual(problems, []);
    console.log(`✓ ${name}`);
  } catch (error) {
    failed++;
    console.log(`✗ ${name}\n${error.stack}\n`);
  }
}
server.close();
process.exit(failed ? 1 : 0);
