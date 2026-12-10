/**
 * Wide wordmark logos found in the 2026-12-10 audit of every logo shown on the
 * site (aspect ratio >= 2.5). Square tiles render them small, so each domain gets
 * exactly one refetch now that `rankBrandLogos` prefers square icons. A domain is
 * done once its `brand_logos.fetched_at` is on or after `WORDMARK_AUDIT_AT`; if
 * the refetch finds nothing better the existing logo is kept.
 */
export const WORDMARK_AUDIT_AT = "2026-12-10T00:00:00Z";

export const WORDMARK_LOGO_URLS: ReadonlySet<string> = new Set([
  "https://media.brand.dev/25b07531-8c99-4d62-9cae-b43c659f8732.svg", // 53.com 1743x317
  "https://media.brand.dev/6b035a51-83f7-4d8b-9214-063802746c9d.svg", // A-Mark Precious Metals 182x52
  "https://media.brand.dev/ed20bb00-2fb1-45c7-a448-31f188589d39.svg", // acculynx.com 300x42
  "https://media.brand.dev/281a4d86-cd63-4025-833b-5b9aa649577b.svg", // accumatica.com 235x60
  "https://media.brand.dev/d6ce4f96-06ad-489d-9ad5-c4e9fd0335aa.svg", // adobe.com 67x16
  "https://media.brand.dev/fc25d019-8a7a-4502-902c-3a33ea7f67de.png", // Aflac 375x122
  "https://media.brand.dev/91cbd04f-3288-4c72-8f8c-d9a94fa4d037.webp", // ahsay.com 588x96
  "https://media.brand.dev/816c2a0f-cb6b-4205-86c6-e87785c77cc6.svg", // Airbnb 102x32
  "https://media.brand.dev/09f91fa4-4ef0-4a8a-bb10-b54cd8a9ad61.svg", // Alaska Air 116x35
  "https://media.brand.dev/a4db0fcb-c970-478d-ae37-c56c591c843b.png", // Albertsons 202x46
  "https://media.brand.dev/c1d2efe9-7efb-4dbe-aee2-1c1bfaa914de.svg", // amd.com 300x72
  "https://media.brand.dev/9b369127-7728-410c-9184-1be6baadcc8d.svg", // American Family Insurance 300x89
  "https://media.brand.dev/f153568b-6900-4b26-a7c7-7aa5a19efaa9.svg", // Amgen 300x77
  "https://media.brand.dev/6482e773-0a8a-4247-9467-42fec4873482.svg", // Andersons 1038x318
  "https://media.brand.dev/9614c4a4-6c61-4b1b-b738-186ceac3849a.svg", // anthropic.com 170x24
  "https://media.brand.dev/d12aa523-ee37-4dec-8702-5a4faccd9321.svg", // Apollo Global Management 1119x171
  "https://media.brand.dev/06a04404-6be0-45da-9c1d-f08e8c592b5c.png", // appliedmaterials.com 1475x461
  "https://media.brand.dev/387f252a-b253-4acf-a9fb-67162196635a.svg", // Aramark 191x48
  "https://media.brand.dev/9ebfaf07-297e-4f48-a701-9c4fac288100.png", // Archer Daniels Midland 478x100
  "https://media.brand.dev/af665bb8-051a-4772-995a-3750e115acde.webp", // arista.com 450x75
  "https://media.brand.dev/b368d076-fffa-444b-a0ff-2685dbfd8608.png", // ARKO 600x60
  "https://media.brand.dev/d1cb68a4-d536-467b-b3d8-f921fcd3ab5a.svg", // Arthur J. Gallagher 300x51
  "https://media.brand.dev/736bd655-78ee-4861-934a-940602f54a84.svg", // Asbury Automotive 300x84
  "https://media.brand.dev/3e7f3c53-07b2-4a63-a85a-90e39b2a1fab.svg", // Assurant 177x37
  "https://media.brand.dev/5dbb3856-8e14-46e7-b7a7-0cdbcdeccdef.svg", // atlassian.com 300x48
  "https://media.brand.dev/5b9b2627-3edd-4376-9e3f-f65210831861.svg", // att.com 98x32
  "https://media.brand.dev/9f972bf0-b888-4a75-8968-a0bbc338f3c0.svg", // Auto-Owners Insurance 300x65
  "https://media.brand.dev/3646fb09-4a8c-4c0f-a2a8-50841b664be8.svg", // Autoliv 234x80
  "https://media.brand.dev/3ba82a48-3fe6-4d81-9f82-6d94b13706c7.svg", // AutoNation 255x35
  "https://media.brand.dev/d9d62ac1-d8fe-4e53-a55c-a6d3527644bf.svg", // Avis Budget 240x40
  "https://media.brand.dev/35899c7a-4944-4942-a7dd-49c509042ae9.svg", // Avnet 300x66
  "https://media.brand.dev/72807915-71f9-4ec8-99fe-3e14336f5f18.png", // Bank of America 360x36
  "https://media.brand.dev/e6b6e416-a542-4903-b818-92e1e3c0dc16.svg", // barracuda.com 300x49
  "https://media.brand.dev/b3848c60-fea8-44b6-87db-4d6f0641148d.svg", // Becton Dickinson 65x25
  "https://media.brand.dev/19a9da85-6eeb-4ae4-85ec-1959bb225733.svg", // berri.ai 300x57
  "https://media.brand.dev/ac8ffe43-8336-4c13-aa00-61f408b02252.webp", // Berry Global 1634x512
  "https://media.brand.dev/ff1da8be-b0bb-4615-95aa-f89a3d01a7f6.svg", // beyondtrust.com 300x86
  "https://media.brand.dev/c5e11100-b9a1-482b-b0de-523890517194.svg", // BlackRock 152x22
  "https://media.brand.dev/7cbe3388-2915-4d8d-9a64-5308d70b01a3.svg", // Boeing 142x33
  "https://media.brand.dev/2368e104-08d5-401c-9c95-40a052dd36d5.svg", // Booking.com 300x56
  "https://media.brand.dev/9d08e1a9-db6d-4ea0-b0fc-ba2e0777624b.svg", // Booz Allen Hamilton 2176x338
  "https://media.brand.dev/faf07243-a26a-4e16-9e98-3f13c49010b9.svg", // Bristol-Myers Squibb 197x28
  "https://media.brand.dev/10e5aa49-e481-464d-a488-06ffde21e5e4.png", // Burlington Stores 230x59
  "https://media.brand.dev/0ca020e1-d847-4492-a9d9-6c432db324dd.svg", // C.H. Robinson Worldwide 300x67
  "https://media.brand.dev/3f9ed609-cab6-47fb-9e48-c6f3c263cf61.png", // Caesars Entertainment 250x48
  "https://media.brand.dev/54eab98c-1197-4ce6-ba38-dcb63c0bbcb7.jpg", // cardinalhealth.com 400x132
  "https://media.brand.dev/21aeb628-ee7b-4bba-8fc0-56ee6f6ef3c4.svg", // CarMax 300x59
  "https://media.brand.dev/e99064a2-af98-4f90-8240-7f46a17c1579.png", // Carrier Global 800x320
  "https://media.brand.dev/1743361d-0d3b-41c7-bcf9-500e0458a53b.svg", // Carvana 146x32
  "https://media.brand.dev/5d3687d9-2670-4359-83a7-85270336d3f1.svg", // CBRE 94x25
  "https://media.brand.dev/d4e80c12-3972-4e80-bf98-980832f8b3f5.png", // Celanese 164x32
  "https://media.brand.dev/7ceb1c9d-2c6a-4e6b-8cf7-1f7fdb57eedd.png", // Centene 270x66
  "https://media.brand.dev/aa51dc64-cf44-472c-a79e-52ab482e3685.svg", // CenterPoint Energy 601x208
  "https://media.brand.dev/c914d07b-cfea-4cd5-b328-15e1b8e3c1c0.svg", // Charter Communications 229x48
  "https://media.brand.dev/5eb913f4-11a6-4e79-be73-a2a2e355f1ad.svg", // checkpoint.com 300x64
  "https://media.brand.dev/ccc7a379-4cc6-4929-9bbd-9d5036a881a8.svg", // Checkr 300x70
  "https://media.brand.dev/792370e1-897a-4bf5-9b54-37af128e9013.png", // Cintas 356x132
  "https://media.brand.dev/2fbb6d7b-6633-431b-aa83-254ebd9b17e5.svg", // citrix.com 302x95
  "https://media.brand.dev/4a94885f-1a3c-476f-b257-07afa779d203.svg", // Cleveland-Cliffs 762x90
  "https://media.brand.dev/6f026070-5a4d-46fc-b407-714237191b3a.png", // CMS Energy 145x35
  "https://media.brand.dev/ac86fede-db1e-4a2b-923f-14a43e5da95f.svg", // Coca-Cola 125x20
  "https://media.brand.dev/535657aa-cefc-4429-bb7e-6b0b804214d8.svg", // Colgate-Palmolive 284x54
  "https://media.brand.dev/195ada55-8e1b-4b20-8326-276fc627d91a.svg", // collabora.com 300x60
  "https://media.brand.dev/2317534d-20b9-467a-991e-a09a4216d92a.webp", // Concentrix 1000x155
  "https://media.brand.dev/57b1f000-4a56-4b5e-b98d-6ffd8db884a0.svg", // ConocoPhillips 300x94
  "https://media.brand.dev/0b66f1c7-05df-45c7-b526-8871724737e9.svg", // Consolidated Edison 300x45
  "https://media.brand.dev/bedf95a7-62b5-4d69-8d28-a81193e354ff.svg", // Constellation Brands 238x32
  "https://media.brand.dev/34392597-adba-453e-8002-7ebff3275b30.png", // Constellation Energy 339x82
  "https://media.brand.dev/b64198b0-84eb-4c69-94b7-11a18813e08f.svg", // Core & Main 228x80
  "https://media.brand.dev/4486d8d4-dc90-40f2-ac8c-d5bfca732c51.svg", // Corebridge Financial 300x100
  "https://media.brand.dev/9f2b1591-1a0c-4501-b74a-28f6c74b458a.jpg", // Corteva 400x80
  "https://media.brand.dev/5d92eb83-64de-48b0-8171-575bc672c3e3.png", // costco.com 507x146
  "https://media.brand.dev/4dca85d0-4562-43ac-88a3-909eea8e7d30.svg", // Coupang 117x27
  "https://media.brand.dev/1263b79a-6a46-429a-a396-046f5e41161e.svg", // Crown 300x96
  "https://media.brand.dev/ccf4c870-ad85-4fbf-a6c5-0c146927d8bd.png", // CSX 322x126
  "https://media.brand.dev/cdb5e141-2457-4502-861b-571da4314022.svg", // Cursor 300x75
  "https://media.brand.dev/e1ffc38e-7a54-4316-85db-4e7d669f12a4.svg", // cvshealth.com 300x41
  "https://media.brand.dev/db1eb6b4-8a3e-45b2-abf9-4f99f8f2fd23.svg", // D.R. Horton 300x100
  "https://media.brand.dev/2abaf866-8549-4e18-b609-db7b6c1b0966.svg", // Darden Restaurants 155x42
  "https://media.brand.dev/5172b3f9-7c0f-4508-bcb4-f29c4e1c47f6.svg", // deepmind.google 144x20
  "https://media.brand.dev/4bb5aa24-d551-4278-a086-88b9e6669bc1.png", // Delek US 3329x512
  "https://media.brand.dev/cbcbb540-613f-4b81-9cc9-de832e2cece5.svg", // delta.com 119x19
  "https://media.brand.dev/84260fa6-31ae-48cd-825b-f348c489582e.svg", // Discover Financial 300x58
  "https://media.brand.dev/48b72834-b27d-496f-a319-62418fc68a32.png", // dollargeneral.com 599x107
  "https://media.brand.dev/9fc90ec2-a966-4252-9227-e7921d4ce7ff.svg", // Dominion Energy 150x53
  "https://media.brand.dev/7c02ddcc-72d3-4c12-88f3-8b8ca990e333.png", // Dover 128x43
  "https://media.brand.dev/58280a64-c862-42cc-b8f1-c082fdc8d828.svg", // Dow 109x36
  "https://media.brand.dev/890077ac-5bde-409b-aa80-543c05812850.svg", // dropbox.com 163x40
  "https://media.brand.dev/d629a8bb-e6c2-420c-9f4d-cc1da9c7e382.svg", // Duke Energy 300x96
  "https://media.brand.dev/fa4ad9ac-ee5a-4bf8-baa9-2e6b17eb044c.png", // DuPont 140x55
  "https://media.brand.dev/031ba190-4d9e-428a-b7d2-c4e5a867ad1a.png", // DXC Technology 520x84
  "https://media.brand.dev/c7eaaae9-33ed-4830-967a-37698fd98951.svg", // Ecolab 146x28
  "https://media.brand.dev/d92dd9f9-23fa-421a-a671-0f71bcf9c668.svg", // Electronic Arts 2225x399
  "https://media.brand.dev/e9962eae-fb0d-4c56-9b7a-93a103d751c3.png", // Endeavor 1000x173
  "https://media.brand.dev/0f766cc9-c6e0-441d-b19e-5e9745e8b7af.png", // Energy Transfer 320x96
  "https://media.brand.dev/5f5cfe37-14dd-4d21-94df-2cac5ed393f4.svg", // Enterprise Products Partners 300x62
  "https://media.brand.dev/5e52cc50-cac8-435f-ac62-26565f0d5bbd.svg", // Erie Insurance 300x118
  "https://media.brand.dev/6b84ad6b-33ea-4489-a583-83246922794a.png", // Estée Lauder 660x46
  "https://media.brand.dev/87646d13-b604-4c67-9a04-3c166dfd0b41.svg", // Eversource Energy 300x39
  "https://media.brand.dev/008e12a3-3301-4b8e-b18d-f123e48559a9.svg", // Exelon 160x40
  "https://media.brand.dev/ed384bad-60a3-47e9-a0f6-d557543e2984.svg", // Expedia 168x24
  "https://media.brand.dev/22247a8e-16c0-4c26-a7e9-667d79e05631.png", // Expeditors International of Washington 296x87
  "https://media.brand.dev/4964ebc9-b27e-4fce-ac30-6772c0d025a5.svg", // exxonmobil.com 134x26
  "https://media.brand.dev/88ab2d96-d9f1-4fea-9800-c0abb6b591d7.png", // Fannie Mae 377x72
  "https://media.brand.dev/2cbd383b-aa02-455c-a45f-d686bc3af434.png", // Farmers Insurance Exchange 2565x512
  "https://media.brand.dev/0a93cef2-9ff0-401c-bc00-4cf0a59ee7d7.png", // FedEx 176x50
  "https://media.brand.dev/35b2795f-8c8e-4ebc-bd02-a1a9928af9ad.svg", // Ferguson 142x18
  "https://media.brand.dev/1c05967c-7905-4dfa-93fb-ab380f1c0ca0.png", // Fidelity National Financial 200x74
  "https://media.brand.dev/8f555d90-9406-4777-8c1d-a71b2a59f690.png", // fidelity.com 164x36
  "https://media.brand.dev/2b9c36b3-69b5-442a-b9f5-6f60420b12fb.png", // First Citizens BancShares 512x76
  "https://media.brand.dev/9fd0e63a-bdf6-4acb-b870-7b882eade921.png", // FirstEnergy 200x60
  "https://media.brand.dev/24758cd0-a1b2-4707-b2f1-ef3aa6a4dec6.png", // Fluor 231x50
  "https://media.brand.dev/ff122d99-f7a1-4bbf-b4af-260f4e388361.svg", // Foot Locker 182x29
  "https://media.brand.dev/ad2c194b-b286-4fc5-af0b-ce692f5f2c7e.svg", // fortinet.com 300x34
  "https://media.brand.dev/2a9cbb77-2add-4181-aa2a-a333eeea42fa.webp", // Franklin Resources 372x72
  "https://media.brand.dev/55ecd782-1542-47a0-bad7-2ee8e9d7cb76.svg", // freddiemac.com 300x69
  "https://media.brand.dev/5ecb9607-1ed6-4704-a6aa-7348fd2da11a.svg", // Freeport-McMoRan 300x36
  "https://media.brand.dev/8660ce4a-d509-43f3-b8b1-d4531fc76590.svg", // GE Vernova 300x66
  "https://media.brand.dev/836f8567-ad40-4709-8453-c2b21042b833.svg", // gitlab.com 134x32
  "https://media.brand.dev/9d0e283c-c7d7-4bba-a634-76e412433163.svg", // Global Partners 1038x76
  "https://media.brand.dev/a2439933-da4d-41f4-9c24-37d457a918e2.svg", // Global Payments 235x36
  "https://media.brand.dev/8933c4cc-fb08-4759-ba55-3a3f36be14af.svg", // google.com 272x92
  "https://media.brand.dev/cb296608-3687-4cfb-9fb2-965bc71d4506.svg", // Graphic Packaging 248x87
  "https://media.brand.dev/5017c25f-5dab-44f3-a840-c0631579e25f.png", // Graybar Electric 800x314
  "https://media.brand.dev/76f436af-eeae-4005-a4fd-2ed1bd077261.svg", // GrubMarket 284x54
  "https://media.brand.dev/ea8640c4-4178-4049-bf63-663ef7e9f03e.png", // Guardian Life 600x111
  "https://media.brand.dev/d15b612d-c9e7-4fa1-a183-2c0277fab270.svg", // gusto.com 147x56
  "https://media.brand.dev/b3bc304c-9762-4530-b64a-dfd9356b6845.svg", // GXO Logistics 94x32
  "https://media.brand.dev/b87c286e-199f-4a05-9735-04ea9b9abf2a.svg", // Halliburton 244x17
  "https://media.brand.dev/fae8d00d-ce60-4298-87ef-a495983bf6b4.svg", // Helicone 4230x1500
  "https://media.brand.dev/703edf44-7e73-4a71-905f-a9b719b8880a.svg", // Henry Schein 300x53
  "https://media.brand.dev/67960f59-01c6-4be9-815c-eee4b637b28f.svg", // Hershey 470x155
  "https://media.brand.dev/0808badc-cba5-44da-9fff-66f3e60adc2c.svg", // honeywell.com 376x82
  "https://media.brand.dev/a40f9184-210e-4453-9577-c51218f8d409.svg", // Huntington Bancshares 300x42
  "https://media.brand.dev/40c6b0d4-1c87-401b-b75c-74cb2b7abaa3.svg", // Illinois Tool Works 118x40
  "https://media.brand.dev/659f0d3c-5b93-458f-94bb-e4d223666a4f.svg", // ingrammicro.com 118x32
  "https://media.brand.dev/600bd912-3d85-4dd7-bca6-4ec68ec52602.svg", // Intel 58x23
  "https://media.brand.dev/cfba4ffb-c149-494b-83c6-a08b4a31ed9b.png", // Interactive Brokers 486x75
  "https://media.brand.dev/cfd74776-5463-4bcf-87bc-6ec8431b978b.svg", // International Paper 182x38
  "https://media.brand.dev/69c344ad-408e-4ef6-a21c-7399b69a66e9.png", // Interpublic 288x44
  "https://media.brand.dev/9f7824ba-bcd7-4ce2-83f2-8b4cb841d6c2.svg", // Intuit 300x95
  "https://media.brand.dev/e0cbcecb-92db-44c2-b71a-841e6dbb4128.svg", // Intuitive Surgical 112x30
  "https://media.brand.dev/37b93488-6f16-4fe6-b45a-fbe6f1ce0495.svg", // IQVIA 178x32
  "https://media.brand.dev/1e745a55-5deb-4898-97d1-579e5538306b.svg", // ivanti.com 518x184
  "https://media.brand.dev/7db0f46c-c3a2-4336-8abb-18c9a5fb64f9.png", // J.B. Hunt Transport Services 1639x418
  "https://media.brand.dev/d6912ee2-f178-4049-b1f3-a756527f5b02.svg", // Jabil 120x20
  "https://media.brand.dev/a38d4f50-00d2-428a-9578-9a1f41addb2a.svg", // Jacobs Solutions 1426x341
  "https://media.brand.dev/4b094e50-a75d-45ee-993a-331190b8a586.svg", // Jefferies Financial 300x65
  "https://media.brand.dev/53bbe85f-369d-4ffd-a835-8ea50a927d3f.svg", // Johnson & Johnson 308x30
  "https://media.brand.dev/65a14292-6d88-4433-a4f0-8159389e7be4.svg", // jpmorganchase.com 300x43
  "https://media.brand.dev/27c24a95-3a49-4c19-bdf5-0451eb9aa86e.svg", // Kenvue 300x69
  "https://media.brand.dev/792f7c8a-4ecb-49fa-9ab1-da4f1fe00df3.png", // Keurig Dr Pepper 218x65
  "https://media.brand.dev/0f90a84b-2c34-4305-bf59-58b3824a4404.svg", // Kimberly-Clark 126x16
  "https://media.brand.dev/6b90073e-eada-44e4-b85a-d2221e58cbd8.png", // Kinder Morgan 300x86
  "https://media.brand.dev/e759b478-8365-49c2-b6b0-70167dc0177d.svg", // KKR 157x43
  "https://media.brand.dev/e64882eb-16df-4fea-a948-9148e3a7c937.svg", // KLA 300x67
  "https://media.brand.dev/4d0c1f91-a573-48a6-99b1-4d26ebbd5eb2.png", // Kraft Heinz 220x37
  "https://media.brand.dev/50b4446a-ae57-49f2-9bb7-022e5d18a797.svg", // Kroger 141x53
  "https://media.brand.dev/baa8968b-23fb-4134-926e-c6c3ade64c57.svg", // Kyndryl 124x40
  "https://media.brand.dev/f128c9f6-55ec-4222-a020-56d68d62ff94.svg", // L3Harris Technologies 300x82
  "https://media.brand.dev/79b24597-6a09-40e1-8f16-a273fcc9f558.png", // Labcorp 200x53
  "https://media.brand.dev/430dde7f-486e-47f3-a233-a9c248b25b3d.png", // Lam Research 188x30
  "https://media.brand.dev/97ff302a-ff76-4b3c-9bde-53f7e7bfd138.svg", // Land O'Lakes 300x61
  "https://media.brand.dev/e2683671-d5c6-4bea-ab25-dfc832945ee7.png", // Langfuse 1024x297
  "https://media.brand.dev/26278f1f-353d-400e-a4c7-d9ca56bc83e5.svg", // Leidos 300x71
  "https://media.brand.dev/31455988-917c-438f-8f89-96374faaac6a.svg", // lifestance.com 250x67
  "https://media.brand.dev/3e93b27b-00d8-4f29-8229-845ff508a70f.svg", // Lincoln National 300x103
  "https://media.brand.dev/46881ab8-a60d-4043-b2f9-9cc0c732f985.svg", // linear.app 88x22
  "https://media.brand.dev/ea3c186b-d90d-4b8e-bfe7-81a4c77eff2e.svg", // Lithia Motors 275x38
  "https://media.brand.dev/56e8cd5d-e915-4d73-9f8f-4ebdc32f187b.png", // LKQ 350x107
  "https://media.brand.dev/e570020e-6f78-4fb6-88dd-345de4c3abdc.svg", // lockheedmartin.com 300x45
  "https://media.brand.dev/03c01c2f-60c3-4ce4-8e35-ffe38f8c8a07.png", // LPL Financial 305x53
  "https://media.brand.dev/a6c6e842-94d4-48c1-a493-2beb87cc239d.svg", // Lumen Technologies 160x22
  "https://media.brand.dev/a9ee84f6-d481-403c-907b-6867eac68f99.svg", // M&T Bank 300x57
  "https://media.brand.dev/873f9f64-e8dd-4a42-8398-cb13d8c96939.svg", // Macy's 220x48
  "https://media.brand.dev/1983009e-51fa-47e6-b3f9-2d468ffcb264.svg", // Manpower 432x78
  "https://media.brand.dev/9e15604f-f336-4441-9f9c-a599280f5945.svg", // Markel 300x34
  "https://media.brand.dev/fe4e28e5-f20c-4cce-ac5d-6bfb658eb011.svg", // marshmclennan.com 215x48
  "https://media.brand.dev/d4f0256f-60d4-4b98-8af5-7fa0dffcca15.png", // MasTec 293x84
  "https://media.brand.dev/8e0109a5-ec38-446e-aefd-bb66e89281e9.svg", // mckesson.com 300x41
  "https://media.brand.dev/21627c33-4843-4d70-acf2-b55d12aefa20.svg", // merck.com 207x62
  "https://media.brand.dev/2a36236b-affb-4792-9251-e7dda308fe99.svg", // meta.com 61x14
  "https://media.brand.dev/88a00922-97cc-4156-a836-7cc9e043edf1.png", // Microchip Technology 208x56
  "https://media.brand.dev/f3ef87f3-d4b9-47b3-9fd8-b9a4311ae59a.svg", // Micron Technology 300x64
  "https://media.brand.dev/938fffed-871d-48a9-8edd-4a08fa5045fb.svg", // mistral.ai 805x182
  "https://media.brand.dev/50fd1c3a-72ab-41dd-9d32-ac07e91a974a.png", // Molina Healthcare 180x54
  "https://media.brand.dev/049de531-7d11-402e-b832-b81947212dbc.svg", // Morgan Stanley 300x43
  "https://media.brand.dev/376bd4ec-f6eb-4e6b-8a0c-7c55edc11575.svg", // Mutual of Omaha Insurance 222x48
  "https://media.brand.dev/1ad15237-2bfc-4e09-b414-26a50d7fe4a7.svg", // n-able.com 177x32
  "https://media.brand.dev/e8544dbb-41fe-4c78-8115-864009879333.svg", // Nordstrom 300x38
  "https://media.brand.dev/909792b7-96bf-47c8-8bcf-a7b525aced32.svg", // Norfolk Southern 214x56
  "https://media.brand.dev/e00db529-e48e-445d-a006-8da714a226a3.svg", // Northrop Grumman 200x45
  "https://media.brand.dev/3ba61ec8-8dad-422e-8e73-6eae8627716f.svg", // Northwestern Mutual 332x40
  "https://media.brand.dev/839e7cb8-0576-4b4d-9a2d-c6de0ce65689.png", // Nucor 320x36
  "https://media.brand.dev/688875d9-76ab-4c2a-bf41-d6cc11e4d4e1.svg", // nvidia.com 117x35
  "https://media.brand.dev/1a964095-ab07-4930-979f-189a58b5ad8c.png", // NVR 179x68
  "https://media.brand.dev/8bac9ad6-94b3-4035-92c3-1bf1f571b15e.svg", // okta.com 128x42
  "https://media.brand.dev/6523d108-1749-4da0-b3f0-c93a3169948e.png", // Old Republic International 615x176
  "https://media.brand.dev/b7dbcdc0-4cc9-4668-94ff-97df225d6767.png", // Omnicom 288x44
  "https://media.brand.dev/c32688d5-f72d-4c30-a0af-40b8422c371b.png", // Oneok 400x123
  "https://media.brand.dev/cb836d48-8189-44f9-8e68-154ba3181a2e.svg", // openai.com 90x24
  "https://media.brand.dev/8e55bc48-0ba7-4f2c-89c8-0c8a6e1c8ed8.png", // Oshkosh 148x47
  "https://media.brand.dev/8b183b41-cedc-41c5-828e-7207b08e4993.png", // Otis Worldwide 100x33
  "https://media.brand.dev/cc2ce26b-0d7c-418a-b1f4-ee6152fb9c06.png", // Ovintiv 1371x512
  "https://media.brand.dev/e6a685cb-ebde-4e53-a035-265ff36cf272.webp", // Owens & Minor 1995x493
  "https://media.brand.dev/37b683c8-5c16-4a95-b898-abcc0d295e01.png", // Packaging Corp. of America 526x110
  "https://media.brand.dev/33187881-1599-4d69-9cb3-d5c86a21ddac.svg", // paloaltonetworks.com 300x56
  "https://media.brand.dev/d24ed39b-3e1f-462c-9bc9-16b851fcbd48.png", // Par Pacific 209x79
  "https://media.brand.dev/e351ef01-7797-47ba-8c8e-a53a3615d476.png", // PepsiCo 1684x512
  "https://media.brand.dev/0919e3ee-17ae-4853-868f-ca984a032a1a.svg", // perforce.com 300x67
  "https://media.brand.dev/4d525b2a-0d9c-4603-8e10-cb158a852eb5.jpg", // PG&E 275x42
  "https://media.brand.dev/1caa9f7b-6bb8-4669-9487-af1a556fd2bd.svg", // Philip Morris 192x44
  "https://media.brand.dev/74996855-3911-4587-b8d5-6b789a0c454a.svg", // Plains GP 300x50
  "https://media.brand.dev/bd253872-b114-4e74-a1ae-4686b5b34bf1.svg", // pornhub.com 91x26
  "https://media.brand.dev/0222f548-0952-4d47-bd34-742fa587aea3.svg", // Progressive 456x54
  "https://media.brand.dev/def5f6e9-60d6-403a-aa6f-99eb12d709c8.svg", // prudential.com 300x71
  "https://media.brand.dev/8af896fb-c161-4177-b0c6-4359ff2e2f65.png", // Pulte 155x56
  "https://media.brand.dev/6af08ca4-fac5-4476-a53c-f97a55c49cf9.svg", // Qualcomm 300x55
  "https://media.brand.dev/507e5e02-2318-4c6c-b659-59ceb1a7b2a3.webp", // Quanta Services 1024x315
  "https://media.brand.dev/12ad9b63-8732-4470-b8e9-3fbe131b8782.png", // Quest Diagnostics 220x70
  "https://media.brand.dev/677bb42b-7b46-4ef2-aeef-cb5a4d296579.svg", // Regeneron Pharmaceuticals 246x50
  "https://media.brand.dev/62939b4e-1fe9-4ea9-acb3-b9a550ba9543.svg", // Regions Financial 181x30
  "https://media.brand.dev/7734d8f9-2d5f-4472-816e-6eb1b0678c0a.svg", // Reliance 408x77
  "https://media.brand.dev/4fbe313f-e57e-436d-9141-9db1c44d6a89.svg", // rentman.io 156x32
  "https://media.brand.dev/4b6aa8a2-c37d-4b7e-9c5c-81a8dcf01f45.svg", // Republic Services 167x54
  "https://media.brand.dev/46a45829-80b9-4572-986c-2b3566ef5616.svg", // rigup.com 1025x251
  "https://media.brand.dev/4631db48-2026-450d-8b6f-f2f8719e40aa.svg", // Rockwell Automation 300x69
  "https://media.brand.dev/859f6a6b-d7b2-4ea6-9c12-e36d9ade28cd.svg", // Ross Stores 300x88
  "https://media.brand.dev/194f0064-d391-4441-a2f8-48100a96d739.svg", // RTX 117x43
  "https://media.brand.dev/109505f0-6109-4935-901f-dcf70583658c.svg", // Science Applications International 300x93
  "https://media.brand.dev/cbdcbe42-77c9-4b50-8fb9-819d0182a3a7.svg", // Securian Financial 300x69
  "https://media.brand.dev/a51d2320-273e-4d8a-98f9-32008bd833ac.png", // Sherwin-Williams 262x88
  "https://media.brand.dev/bdd862d8-61df-4ee8-893d-ad605d7501bc.svg", // Skechers U.S.A. 150x15
  "https://media.brand.dev/9ec1e86a-62f6-478a-b548-425dc4d1f4fe.svg", // Solventum 300x75
  "https://media.brand.dev/551339a4-9ffa-43dd-9e54-8b5264e46dc5.svg", // sonicwall.com 600x97
  "https://media.brand.dev/c1de60c7-95b2-433d-be71-2e9a91c9beb3.png", // soundchecklive.io 2450x512
  "https://media.brand.dev/1e8b0b21-06b5-4aac-985f-a8024936c5ad.svg", // southerncompany.com 263x37
  "https://media.brand.dev/71f862a5-d5c7-4aed-9e86-dfda78be9ecb.svg", // spotio.com 207x44
  "https://media.brand.dev/c2c59545-10e4-4993-a7a4-c2d6166cb021.svg", // stonex.com 137x30
  "https://media.brand.dev/46132fad-0799-4bbc-8c81-8fbd394f8567.png", // Stryker 192x48
  "https://media.brand.dev/4d228bf5-f2fb-4ba5-9637-8a2afe2b40af.svg", // Suno 606x149
  "https://media.brand.dev/c676103d-f1fc-4b4a-a9ea-c4a9f2c2eef1.png", // Synchrony Financial 128x44
  "https://media.brand.dev/94e57502-451d-4bcd-a742-172dea07d581.svg", // synmax.com 341x88
  "https://media.brand.dev/6543ad2d-acad-4705-95de-b1c0f930686d.svg", // Taylor Morrison Home 149x28
  "https://media.brand.dev/6244fd22-047f-4a7b-8123-bf71f8b6170c.png", // tdsynnex.com 370x72
  "https://media.brand.dev/987e8602-4c6f-444e-8abd-9ac437c0bb92.svg", // Texas Instruments 280x36
  "https://media.brand.dev/7ee6375f-b573-4f5e-8251-47d3bf9f1fe4.svg", // Thrivent Financial for Lutherans 170x37
  "https://media.brand.dev/56fb0212-da42-467d-9bbc-bb978b342177.svg", // Toll Brothers 300x58
  "https://media.brand.dev/7565200f-81c9-4cb6-9353-f9f3ebde76a6.svg", // Tractor Supply 180x44
  "https://media.brand.dev/6ba756eb-2834-4d21-85fd-eeea20cfa5e4.jpg", // TransDigm 250x79
  "https://media.brand.dev/2ef058f6-0f7f-4cee-b68f-6841b1c65027.svg", // Travelers 147x30
  "https://media.brand.dev/d6ecc440-a10e-48ce-b561-fd3e0fc6a9c6.svg", // Trigger.dev 150x59
  "https://media.brand.dev/5c05c6d9-0ad5-4202-b669-e72c7621d8e5.jpg", // truckpacker.com 1200x135
  "https://media.brand.dev/c34b794d-00c6-420c-a85f-022b45e1b95c.svg", // Truist Financial 200x80
  "https://media.brand.dev/63ad9f45-7916-465d-8704-cc9be1442e42.svg", // U.S. Bancorp 300x84
  "https://media.brand.dev/cd044856-a258-4881-ab22-e42603634185.svg", // United Rentals 300x81
  "https://media.brand.dev/e98e09af-878d-40d1-8a09-e087c22f3a26.svg", // United States Steel 249x49
  "https://media.brand.dev/86448242-16d0-49a9-b117-b484f575a9e7.svg", // unitedhealthgroup.com 300x25
  "https://media.brand.dev/d9464cb5-6fc9-4525-9697-e86fa5bc8542.png", // Universal Health Services 499x160
  "https://media.brand.dev/a02777a4-b5d5-495e-aa61-ff823faa45e0.svg", // Vertiv 190x48
  "https://media.brand.dev/38b01d4f-a81d-429c-a77e-05865fd1ec43.svg", // visa.com 257x80
  "https://media.brand.dev/e55ef6be-a647-4829-8a1e-4c3bc1584d62.png", // Vistra 292x100
  "https://media.brand.dev/dd43e2f5-20db-499c-b1e6-b77e4000c516.svg", // Voya Financial 300x93
  "https://media.brand.dev/1d784c0b-580c-4abd-832b-7e6e29921201.svg", // W.W. Grainger 136x32
  "https://media.brand.dev/bb7c476d-5ab3-4228-b8df-093c7da89ef8.svg", // Waste Management 103x38
  "https://media.brand.dev/9b517388-d23a-48c6-8530-a8d54a31ecea.png", // Wells Fargo 220x23
  "https://media.brand.dev/4210a78c-2360-45f7-b0bd-f39ab66225ea.svg", // Westlake 175x32
  "https://media.brand.dev/3e3bfd80-4c05-42b3-92fe-b96a29e51001.jpg", // Whirlpool 240x80
  "https://media.brand.dev/a5affa02-f048-446f-9e9e-857fded5b1d5.webp", // wso2.com 1277x317
  "https://media.brand.dev/8f1eaa27-63d6-481c-9e47-e8f39f98ac00.svg", // Xcel Energy 300x59
  "https://media.brand.dev/f14954bb-8d6a-4770-b3ef-8b8faf6ee74c.svg", // XPO 55x20
  "https://media.brand.dev/150442f6-4d7b-49ec-b818-bf5df069667d.svg", // Xylem 83x32
  "https://media.brand.dev/933bc122-66fe-43a5-9bda-30a6f4328eca.svg", // yahoo.com 300x84
  "https://media.brand.dev/97c73ec8-959f-4ae1-bcb8-0b750655683b.svg", // Yum Brands 300x68
  "https://media.brand.dev/38c2c3a0-f4a0-4b9a-9ba4-36295ad95f56.svg", // Zoetis 85x33
  "https://media.brand.dev/1dbafdfb-d927-4b47-bba0-cd16d3f0ebd8.png", // zyxel.com 130x50
]);
