import { paceStaffSignIn } from './staff-sign-in-cadence';
import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
test('two browser sessions: partial bill, new menu item, cashier posting, day closing and revision history',async({browser,page},info)=>{
 const api=process.env.E2E_API!,site=process.env.E2E_SITE!,credential=process.env.E2E_PASSWORD!;
 const jsErrors:string[]=[];page.on('pageerror',e=>jsErrors.push(e.message));
 // Start with the cashier: the mobile guest never inherits staff cookies or a test-only auth bypass.
 await page.setViewportSize({width:1365,height:860});
 await page.goto('/admin/tables/table-12');
 await page.getByLabel('Restoran kodu').fill('demo-restaurant');
 await page.getByLabel('Kullanıcı adı').fill('test-kasa');
 await page.getByLabel('Parola').fill(credential);await paceStaffSignIn(); await page.getByRole('button',{name:'Giriş yap'}).click();
 const qr=await page.getByRole('link',{name:'Müşteri Ekranını Aç'}).getAttribute('href');
 expect(qr).toMatch(/^\/table\/[A-Za-z0-9_-]{43}$/);
 const guest=await browser.newContext({baseURL:site,viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1,locale:'tr-TR'});
 try{
  const phone=await guest.newPage();phone.on('pageerror',e=>jsErrors.push(e.message));await phone.goto(qr!);
  const choice=phone.getByRole('radio',{name:/Tutar gir/});await choice.check();
  await phone.getByLabel(/Payınız \(TL\)/).fill('100,00');
  await phone.getByRole('button',{name:'Tutarı kontrol et'}).click();
  await phone.getByRole('checkbox',{name:'Bahşiş ekle'}).check();await phone.getByRole('button',{name:'%10',exact:true}).click();
  const pay=phone.getByRole('button',{name:/110.*ödemeyi onayla/i});
  await expect(pay).toBeEnabled();
  if(process.env.E2E_SCREENSHOTS==='1')await phone.screenshot({path:info.outputPath('mobile-checkout.png'),fullPage:true});
  await pay.click();await expect(phone.getByRole('heading',{name:'Deneme ödemesi tamamlandı'})).toBeVisible();
  await expect(phone.getByText(/karttan para çekilmedi/)).toBeVisible();
  const receiptUrl=phone.url();await phone.reload();await expect(phone.getByRole('heading',{name:'Deneme ödemesi tamamlandı'})).toBeVisible();
  // New order after partial payment: never reset the posted 100 TL of principal, nor add tip to the bill.
  await phone.goto(qr!.replace('/table/','/menu/'));
  if(process.env.E2E_SCREENSHOTS==='1'){await expect(phone.getByRole('heading',{name:'Ayran',exact:true})).toBeVisible();await phone.screenshot({path:info.outputPath('mobile-menu.png')});}
  const ayran=phone.getByRole('article').filter({has:phone.getByRole('heading',{name:'Ayran',exact:true})});
  await ayran.getByRole('button',{name:'Ayran sepete ekle',exact:true}).click();
  const send=phone.getByRole('button',{name:/^Siparişi Gönder$|^Sipariş İsteği Gönder$/}).filter({visible:true}).first();
  await send.click();
  await expect(phone).toHaveURL(/\/table\//);
  await page.goto('/admin/pending-orders');
  const request=page.getByRole('article').filter({hasText:'Ayran'});
  await expect(request).toBeVisible();await request.getByRole('button',{name:'Onayla'}).click();
  await expect(request).toHaveCount(0);
  await phone.getByRole('button',{name:'Garson Çağır'}).click(); await expect(phone.getByRole('button',{name:'Garson çağrıldı'})).toBeVisible();
  if(process.env.E2E_SCREENSHOTS==='1'){
    await page.goto('/admin/dashboard');await expect(page.getByRole('heading',{name:'Restoran özeti'})).toBeVisible();
    await expect(page.getByRole('heading',{name:'Masa Özeti'})).toBeVisible();
    await expect(page.getByRole('link').filter({hasText:'Masa 12'}).filter({hasText:'1 garson çağrısı'})).toBeVisible();
    await page.screenshot({path:info.outputPath('operations-dashboard.png')});
    const kitchen=await browser.newContext({baseURL:site,viewport:{width:1365,height:860},locale:'tr-TR'});
    try{const k=await kitchen.newPage();await k.goto('/admin/kitchen');await k.getByLabel('Restoran kodu').fill('demo-restaurant');
      await k.getByLabel('Kullanıcı adı').fill('test-mutfak');await k.getByLabel('Parola').fill(credential);
      await paceStaffSignIn(); await k.getByRole('button',{name:'Giriş yap'}).click();await expect(k.getByRole('heading',{name:'Mutfak Ekranı'})).toBeVisible();
      await expect(k.getByRole('heading',{name:'Ayran',exact:true}).first()).toBeVisible();const food=(name:string)=>k.getByRole('article').filter({has:k.getByRole('heading',{name,exact:true})}).first();
      await food('Lahmacun').getByRole('button',{name:'Hazırlamaya başla'}).click();await expect(k.getByRole('region',{name:'Hazırlanıyor',exact:true})).toContainText('Lahmacun');
      await food('Künefe').getByRole('button',{name:'Hazırlamaya başla'}).click();await food('Künefe').getByRole('button',{name:'Hazır bildir'}).click();
      await expect(k.getByRole('region',{name:'Servise hazır',exact:true})).toContainText('Künefe');await k.screenshot({path:info.outputPath('kitchen-board.png')});
    }finally{await kitchen.close();}
  }
  // Another phone must not be told that its different note reached staff when an open note exists.
  const firstNote='Test için ilk servis notu';
  const nextNote='Test için ikinci servis notu';
  await phone.getByPlaceholder('Restorana not gönder').fill(firstNote);
  await phone.getByRole('button',{name:'Not Gönder',exact:true}).click();
  await expect(phone.getByRole('button',{name:'Not gönderildi',exact:true})).toBeVisible();
  const secondGuest=await browser.newContext({baseURL:site,viewport:{width:390,height:844},locale:'tr-TR'});
  try{
    const secondPhone=await secondGuest.newPage();await secondPhone.goto(qr!);
    const draft=secondPhone.getByPlaceholder('Restorana not gönder');
    await draft.fill(nextNote);
    await secondPhone.getByRole('button',{name:'Not Gönder',exact:true}).click();
    await expect(secondPhone.getByText(/Yeni notunuz iletilmedi/)).toBeVisible();
    await expect(draft).toHaveValue(nextNote);
    await expect(secondPhone.getByRole('button',{name:'Not Gönder',exact:true})).toBeEnabled();
    await expect(secondPhone.getByText(firstNote,{exact:true})).toHaveCount(0);
  }finally{await secondGuest.close();}
  // A real guest bill request arrives in the staff queue and completing it
  // must leave the outstanding adisyon unchanged for the explicit tender below.
  await page.goto('/admin/table-actions');
  const noteCard=page.getByRole('article',{name:'Masa 12 · Not'});
  await expect(noteCard).toHaveCount(1);
  await expect(noteCard).toContainText(firstNote);
  await expect(page.getByText(nextNote,{exact:true})).toHaveCount(0);
  await noteCard.getByRole('button',{name:'İsteği tamamla'}).click();
  await expect(noteCard).toHaveCount(0);
  const openQueue=page.getByRole('article',{name:'Masa 12 · Garson Çağırma'});
  await expect(openQueue.getByRole('button',{name:'Görüldü'})).toBeEnabled();
  await phone.getByRole('button',{name:'Hesap İste',exact:true}).click();
  await expect(phone.getByRole('button',{name:'Hesap istendi',exact:true})).toBeVisible();
  const billRequest=page.getByRole('article',{name:'Masa 12 · Hesap İsteme'});
  await expect(billRequest.getByRole('button',{name:'Hesap isteğini tamamla'})).toBeEnabled();
  await billRequest.getByRole('button',{name:'Görüldü'}).click();
  await expect(billRequest).toHaveCount(0);
  await page.getByRole('button',{name:'Görüldü',exact:true}).and(page.locator('[aria-pressed]')).click();
  await expect(billRequest.getByRole('button',{name:'Hesap isteğini tamamla'})).toBeEnabled();
  await billRequest.getByRole('button',{name:'Hesap isteğini tamamla'}).click();
  await expect(billRequest).toHaveCount(0);
  await page.getByRole('button',{name:'Çözüldü',exact:true}).click();
  await expect(billRequest).toBeVisible();
  await expect(billRequest.getByRole('button')).toHaveCount(0);
  await page.goto('/admin/tables/table-12');
  const tender=page.getByRole('region',{name:'Kasa tahsilatı'});
  await expect(tender).toContainText('205,00');
  await tender.getByRole('button',{name:'POS slipi aldım'}).click();
  await expect(tender).toContainText(/205,00.*fiziksel POS/i);
  await tender.getByRole('button',{name:'Tahsilatı onayla'}).click();
  await expect(page.getByText('Ödeme alındı, masa 3 dakika içinde boşalacak',{exact:false})).toBeVisible();
  await page.goto('/admin/closing');
  await expect(page.getByRole('heading',{name:'Gün sonu kontrolü'})).toBeVisible();
  await expect(page.getByText(/Test \/ sandbox: 1 kayıt/)).toContainText('110,00');
  await page.getByRole('button',{name:'Fiziksel POS işlem listesini aç'}).click();
  const posEntries=page.getByRole('region',{name:'Fiziksel POS işlemleri',exact:true});
  await expect(posEntries).toContainText('205,00');
  await page.getByRole('button',{name:'Fiziksel POS işlem listesini kapat'}).click();
  await expect(posEntries).toHaveCount(0);
  await page.getByLabel('Fiziksel POS sayımı (TL)').fill('205,00');
  await expect(page.getByText('Eşleşiyor',{exact:true})).toBeVisible();
  await page.getByLabel(/Sayım notu/).fill('Örnek terminal raporuyla eşleşti.');
  // Opening the previous calendar day overview must not change or save the selected day's draft.
  const midnight=page.getByRole('region',{name:'Gece yarısı kontrolü'});
  await midnight.getByRole('button',{name:'Önceki günü karşılaştır'}).click();
  await expect(midnight.getByRole('article',{name:/tahsilatları/})).toHaveCount(2);
  await expect(midnight.getByRole('article').filter({hasText:'(seçili gün)'})).toContainText('205,00');
  await expect(midnight.getByText(/vardiya veya banka mutabakatı değildir/)).toBeVisible();
  await midnight.getByRole('button',{name:'Önceki günün sayımını aç'}).click();
  await expect(page.getByRole('group',{name:'Kaydedilmemiş sayım var'})).toBeVisible();
  await page.getByRole('button',{name:'Taslağı koru'}).click();
  await expect(page.getByLabel('Fiziksel POS sayımı (TL)')).toHaveValue('205,00');
  await expect(page.getByLabel(/Sayım notu/)).toHaveValue('Örnek terminal raporuyla eşleşti.');
  await midnight.getByRole('button',{name:'Önceki günü gizle'}).click();
  await expect(midnight.getByRole('article',{name:/tahsilatları/})).toHaveCount(0);

  await page.getByRole('button',{name:'Sayımı kaydet'}).click();
  await expect(page.getByRole('status').filter({hasText:'Sayım kaydı saklandı'})).toBeVisible();
  await expect(page.getByText('Örnek terminal raporuyla eşleşti.',{exact:true})).toBeVisible();
  if(process.env.E2E_SCREENSHOTS==='1')await page.screenshot({path:info.outputPath('cashier-day-close.png'),fullPage:true});
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'CSV indir'}).click()]);
  expect(download.suggestedFilename()).toMatch(/^gun-sonu-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv=await readFile((await download.path())!,'utf8');expect(csv).toContain('Fiziksel POS');expect(csv).toContain('205,00');expect(csv).toContain('Test / sandbox');
  await page.reload();await expect(page.getByText('Örnek terminal raporuyla eşleşti.',{exact:true})).toBeVisible();
  // Export the saved observation, not the editable current-day count.
  const [saved] = await Promise.all([page.waitForEvent('download'), page.getByRole('button',{name:/Kayıtlı sayım dökümünü indir:/}).click()]);
  expect(saved.suggestedFilename()).toMatch(/^sayim-\d{4}-\d{2}-\d{2}-[A-Za-z0-9_-]+\.csv$/);
  const evidence = await readFile((await saved.path())!,'utf8');
  expect(evidence).toContain('"205,00";"205,00";"0,00"');
  expect(evidence).toContain('Örnek terminal raporuyla eşleşti.');

  // Same real report snapshot shown to the cashier: export from loaded dates, not edited drafts.
  await page.goto('/admin/reports');
  await expect(page.getByRole('heading',{name:/Gösterilen dönem:/})).toBeVisible();
  const originalDay=await page.getByLabel('Başlangıç tarihi').inputValue();
  const previousDay=new Date(Date.parse(originalDay+'T00:00:00Z')-86400000).toISOString().slice(0,10);
  await page.getByLabel('Başlangıç tarihi').fill(previousDay);
  await expect(page.getByText(/Tarih alanları değişti/)).toBeVisible();
  for(const [name,slug] of [['Rapor özeti','ozet'],['Günlük tahsilat','gunluk-tahsilat'],['Ödeme türleri','odeme-turleri'],['Kapanan adisyonların ürünleri','urunler'],['Masa performansı','masa-performansi']]){
    const [file]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:name+' CSV indir',exact:true}).click()]);
    expect(file.suggestedFilename()).toBe(`rapor-${slug}-${originalDay}-${originalDay}.csv`);
    const bytes=await readFile((await file.path())!,'utf8');
    expect(bytes.charCodeAt(0)).toBe(0xfeff);
    expect(bytes).toContain('Başlangıç (TSİ)');
    if(slug==='odeme-turleri'){
      expect(bytes).toContain('Fiziksel POS');
      expect(bytes).not.toContain('mock-stripe');
      expect(bytes).not.toContain('Test / sandbox');
    }
  }

  // Only synthetic fixtures. Customer never gains records of the cashier and the closed-visit receipt remains readable.
  expect((await guest.request.get(api+'/api/admin/reports/closing')).status()).toBe(401);
  await phone.goto(receiptUrl);await expect(phone.getByRole('heading',{name:'Deneme ödemesi tamamlandı'})).toBeVisible();
  expect(await phone.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  expect(jsErrors).toEqual([]);
 }finally{await guest.close();}
});
test('direct receipt links without a visit or verified transaction never grant success',async({page})=>{
 await page.goto('/checkout/success?paymentId=not-a-real-receipt');
 await expect(page.getByRole('heading',{name:'Ödeme doğrulanamadı'})).toBeVisible();
 await expect(page.getByRole('heading',{name:'Ödeme alındı'})).toHaveCount(0);
});
