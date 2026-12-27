/**
 * Square-icon replacements for wide wordmark logos, from a 2026-12-10 audit of
 * every logo on the site. Each pair maps the stored wordmark URL (in `lookups`
 * or `brand_logos`) to the icon that context.dev's brand lookup returned once
 * `rankBrandLogos` preferred square icons; every pair was reviewed by eye and
 * worse or wrong results were left out. Applied at display time by
 * `displayLogoUrl`, so stored rows and scores are untouched.
 */
export const LOGO_REPLACEMENTS: ReadonlyMap<string, string> = new Map([
  [
    "https://media.brand.dev/25b07531-8c99-4d62-9cae-b43c659f8732.svg",
    "https://media.brand.dev/c21f6ed6-36b6-46fb-afbe-bf0a2b015e1e.png",
  ], // 53.com
  [
    "https://media.brand.dev/ed20bb00-2fb1-45c7-a448-31f188589d39.svg",
    "https://media.brand.dev/5bfe808b-0318-4aac-9c30-27a56a1efa56.webp",
  ], // acculynx.com
  [
    "https://media.brand.dev/9ebfaf07-297e-4f48-a701-9c4fac288100.png",
    "https://media.brand.dev/df9fbeb1-0d4a-4619-8825-56f2ca78ef90.png",
  ], // adm.com
  [
    "https://media.brand.dev/d6ce4f96-06ad-489d-9ad5-c4e9fd0335aa.svg",
    "https://media.brand.dev/e1e61096-9315-4229-8703-aed7e0a4518d.svg",
  ], // adobe.com
  [
    "https://media.brand.dev/fc25d019-8a7a-4502-902c-3a33ea7f67de.png",
    "https://media.brand.dev/0be51b8b-bcc9-4b42-84b7-74f5ad618ee1.png",
  ], // aflac.com
  [
    "https://media.brand.dev/91cbd04f-3288-4c72-8f8c-d9a94fa4d037.webp",
    "https://media.brand.dev/6ec9165d-cb2b-4916-87e9-67a1fb15d645.png",
  ], // ahsay.com
  [
    "https://media.brand.dev/816c2a0f-cb6b-4205-86c6-e87785c77cc6.svg",
    "https://media.brand.dev/6cf35b64-2c9d-4c86-9ad7-7dc2332f125d.png",
  ], // airbnb.com
  [
    "https://media.brand.dev/d1cb68a4-d536-467b-b3d8-f921fcd3ab5a.svg",
    "https://media.brand.dev/ffcfb6ee-10e5-4ea2-b735-a4d70f812707.png",
  ], // ajg.com
  [
    "https://media.brand.dev/09f91fa4-4ef0-4a8a-bb10-b54cd8a9ad61.svg",
    "https://media.brand.dev/a3514b29-7160-4570-af77-3b5877993ef0.png",
  ], // alaskaair.com
  [
    "https://media.brand.dev/a4db0fcb-c970-478d-ae37-c56c591c843b.png",
    "https://media.brand.dev/665af686-71b8-40f5-9c9a-e585d942a74d.png",
  ], // albertsonscompanies.com
  [
    "https://media.brand.dev/6b035a51-83f7-4d8b-9214-063802746c9d.svg",
    "https://media.brand.dev/c696b038-8b19-42db-b5df-48707d0adf04.png",
  ], // amark.com
  [
    "https://media.brand.dev/9614c4a4-6c61-4b1b-b738-186ceac3849a.svg",
    "https://media.brand.dev/0c256f3c-fcd5-4c0e-b29e-414778aa6d1d.svg",
  ], // anthropic.com
  [
    "https://media.brand.dev/d12aa523-ee37-4dec-8702-5a4faccd9321.svg",
    "https://media.brand.dev/9b9dc208-5567-4f3c-92d8-f237b5c7a454.png",
  ], // apollo.com
  [
    "https://media.brand.dev/387f252a-b253-4acf-a9fb-67162196635a.svg",
    "https://media.brand.dev/d50df3e9-4637-4eb1-b522-295385dfcc7f.svg",
  ], // aramark.com
  [
    "https://media.brand.dev/af665bb8-051a-4772-995a-3750e115acde.webp",
    "https://media.brand.dev/21c61573-1d76-4203-af8a-29701aac8b02.jpg",
  ], // arista.com
  [
    "https://media.brand.dev/b368d076-fffa-444b-a0ff-2685dbfd8608.png",
    "https://media.brand.dev/954c92da-0ce4-4745-bb28-c3de53207aec.png",
  ], // arkocorp.com
  [
    "https://media.brand.dev/9f972bf0-b888-4a75-8968-a0bbc338f3c0.svg",
    "https://media.brand.dev/4382cfdd-a34d-4fb8-aae5-cc7bb7cfaa00.png",
  ], // auto-owners.com
  [
    "https://media.brand.dev/3ba82a48-3fe6-4d81-9f82-6d94b13706c7.svg",
    "https://media.brand.dev/8b1b0557-0c1b-421a-9b70-1bb9ca22ea16.png",
  ], // autonation.com
  [
    "https://media.brand.dev/d9d62ac1-d8fe-4e53-a55c-a6d3527644bf.svg",
    "https://media.brand.dev/b765ed5a-33dd-4503-a9b2-70e942e8f46b.png",
  ], // avisbudgetgroup.com
  [
    "https://media.brand.dev/35899c7a-4944-4942-a7dd-49c509042ae9.svg",
    "https://media.brand.dev/c2230edd-6179-4957-a910-a10bcaf4abc7.png",
  ], // avnet.com
  [
    "https://media.brand.dev/72807915-71f9-4ec8-99fe-3e14336f5f18.png",
    "https://media.brand.dev/3a51bb9e-97e9-4ae2-b75e-e9f2f398cfee.png",
  ], // bankofamerica.com
  [
    "https://media.brand.dev/e6b6e416-a542-4903-b818-92e1e3c0dc16.svg",
    "https://media.brand.dev/f270e426-e108-423a-8338-3b5faedccc35.png",
  ], // barracuda.com
  [
    "https://media.brand.dev/b3848c60-fea8-44b6-87db-4d6f0641148d.svg",
    "https://media.brand.dev/999b4ffd-8dc7-495d-bf00-29dfb42ea56e.png",
  ], // bd.com
  [
    "https://media.brand.dev/19a9da85-6eeb-4ae4-85ec-1959bb225733.svg",
    "https://media.brand.dev/ba882a1b-0a39-413f-8ba0-c2bf8794e405.png",
  ], // berri.ai
  [
    "https://media.brand.dev/ac8ffe43-8336-4c13-aa00-61f408b02252.webp",
    "https://media.brand.dev/9c136e4e-41fb-424f-8e34-46486baa0fb0.svg",
  ], // berryglobal.com
  [
    "https://media.brand.dev/ff1da8be-b0bb-4615-95aa-f89a3d01a7f6.svg",
    "https://media.brand.dev/0ee774f2-44c5-428a-aa83-b9c63fdc90a0.jpg",
  ], // beyondtrust.com
  [
    "https://media.brand.dev/faf07243-a26a-4e16-9e98-3f13c49010b9.svg",
    "https://media.brand.dev/fdc9ac8e-94cb-4812-af08-28b597794014.jpg",
  ], // bms.com
  [
    "https://media.brand.dev/9d08e1a9-db6d-4ea0-b0fc-ba2e0777624b.svg",
    "https://media.brand.dev/59ad8f57-5a73-469a-a3ea-643663b39fb4.png",
  ], // boozallen.com
  [
    "https://media.brand.dev/54eab98c-1197-4ce6-ba38-dcb63c0bbcb7.jpg",
    "https://media.brand.dev/d641dfbc-f00e-4c6b-943c-0cdc3e19c7ab.png",
  ], // cardinalhealth.com
  [
    "https://media.brand.dev/21aeb628-ee7b-4bba-8fc0-56ee6f6ef3c4.svg",
    "https://media.brand.dev/8a94fe86-9045-4d42-89e8-a71f4146fb64.png",
  ], // carmax.com
  [
    "https://media.brand.dev/1743361d-0d3b-41c7-bcf9-500e0458a53b.svg",
    "https://media.brand.dev/96e99d32-2d72-4953-a91a-cbfaa3a31870.png",
  ], // carvana.com
  [
    "https://media.brand.dev/bedf95a7-62b5-4d69-8d28-a81193e354ff.svg",
    "https://media.brand.dev/313a0ca2-208f-47d0-a9c9-a57b7d8868b9.png",
  ], // cbrands.com
  [
    "https://media.brand.dev/5d3687d9-2670-4359-83a7-85270336d3f1.svg",
    "https://media.brand.dev/00ec7cfd-4962-43e8-acc7-c3fae9ae4fee.png",
  ], // cbre.com
  [
    "https://media.brand.dev/d4e80c12-3972-4e80-bf98-980832f8b3f5.png",
    "https://media.brand.dev/dbf69385-cb79-4eaa-9027-6f31c4b91291.png",
  ], // celanese.com
  [
    "https://media.brand.dev/aa51dc64-cf44-472c-a79e-52ab482e3685.svg",
    "https://media.brand.dev/98d0f573-d163-494a-b1b3-e89532790c03.svg",
  ], // centerpointenergy.com
  [
    "https://media.brand.dev/5eb913f4-11a6-4e79-be73-a2a2e355f1ad.svg",
    "https://media.brand.dev/1dcc263f-d115-464b-9f48-125b3c61b239.png",
  ], // checkpoint.com
  [
    "https://media.brand.dev/0ca020e1-d847-4492-a9d9-6c432db324dd.svg",
    "https://media.brand.dev/c17e4722-cd36-4ee6-b9d6-df4a30218182.svg",
  ], // chrobinson.com
  [
    "https://media.brand.dev/4a94885f-1a3c-476f-b257-07afa779d203.svg",
    "https://media.brand.dev/309100a9-5e2b-41c0-a397-42d60ca08155.png",
  ], // clevelandcliffs.com
  [
    "https://media.brand.dev/535657aa-cefc-4429-bb7e-6b0b804214d8.svg",
    "https://media.brand.dev/a91bbb49-f999-44ad-9a85-e572f9c3c603.svg",
  ], // colgatepalmolive.com
  [
    "https://media.brand.dev/195ada55-8e1b-4b20-8326-276fc627d91a.svg",
    "https://media.brand.dev/395a6290-cbee-46e9-a943-7eb58b42e42b.png",
  ], // collabora.com
  [
    "https://media.brand.dev/2317534d-20b9-467a-991e-a09a4216d92a.webp",
    "https://media.brand.dev/aa645021-b9e7-459a-8548-ac5956f5f183.png",
  ], // concentrix.com
  [
    "https://media.brand.dev/0b66f1c7-05df-45c7-b526-8871724737e9.svg",
    "https://media.brand.dev/d471b701-aa95-418d-bdbc-11539b20f156.png",
  ], // conedison.com
  [
    "https://media.brand.dev/57b1f000-4a56-4b5e-b98d-6ffd8db884a0.svg",
    "https://media.brand.dev/8100ffde-0ef3-40f1-9c74-cf4c5f62ca14.png",
  ], // conocophillips.com
  [
    "https://media.brand.dev/34392597-adba-453e-8002-7ebff3275b30.png",
    "https://media.brand.dev/ee9f714f-a698-402d-aa0a-f9205bd6fe80.png",
  ], // constellationenergy.com
  [
    "https://media.brand.dev/1263b79a-6a46-429a-a396-046f5e41161e.svg",
    "https://media.brand.dev/a119e6da-fd9a-4e82-91bd-f3c06c7fc3f9.svg",
  ], // crowncork.com
  [
    "https://media.brand.dev/2abaf866-8549-4e18-b609-db7b6c1b0966.svg",
    "https://media.brand.dev/11ff8cff-3774-4fb5-a40d-e26a6d80cbc5.png",
  ], // darden.com
  [
    "https://media.brand.dev/5172b3f9-7c0f-4508-bcb4-f29c4e1c47f6.svg",
    "https://media.brand.dev/1b017371-9382-44f8-8739-8938a6f495e1.png",
  ], // deepmind.google
  [
    "https://media.brand.dev/cbcbb540-613f-4b81-9cc9-de832e2cece5.svg",
    "https://media.brand.dev/a20b0046-f299-421b-97a3-d20481463251.png",
  ], // delta.com
  [
    "https://media.brand.dev/48b72834-b27d-496f-a319-62418fc68a32.png",
    "https://media.brand.dev/75e3ed0c-b227-401d-ab31-857216291c17.png",
  ], // dollargeneral.com
  [
    "https://media.brand.dev/9fc90ec2-a966-4252-9227-e7921d4ce7ff.svg",
    "https://media.brand.dev/2153cbd8-367d-491a-bccc-604c0bacc2b5.png",
  ], // dominionenergy.com
  [
    "https://media.brand.dev/db1eb6b4-8a3e-45b2-abf9-4f99f8f2fd23.svg",
    "https://media.brand.dev/a3f991be-63a0-4f48-a84c-8b89ebea646a.png",
  ], // drhorton.com
  [
    "https://media.brand.dev/d629a8bb-e6c2-420c-9f4d-cc1da9c7e382.svg",
    "https://media.brand.dev/21719c97-dd4a-4d66-a225-611f06ecd378.png",
  ], // duke-energy.com
  [
    "https://media.brand.dev/d92dd9f9-23fa-421a-a671-0f71bcf9c668.svg",
    "https://media.brand.dev/e7b0f0e7-b857-4e5b-83ff-08a61e88e911.png",
  ], // ea.com
  [
    "https://media.brand.dev/c7eaaae9-33ed-4830-967a-37698fd98951.svg",
    "https://media.brand.dev/edbac42c-cf67-4b2c-8d36-bc017654f003.png",
  ], // ecolab.com
  [
    "https://media.brand.dev/e9962eae-fb0d-4c56-9b7a-93a103d751c3.png",
    "https://media.brand.dev/6787daaf-f7ee-4973-bc7e-af89c2b24dc9.jpg",
  ], // endeavorco.com
  [
    "https://media.brand.dev/0f766cc9-c6e0-441d-b19e-5e9745e8b7af.png",
    "https://media.brand.dev/5304a970-39fb-450c-9523-c7831ae39b3a.svg",
  ], // energytransfer.com
  [
    "https://media.brand.dev/5f5cfe37-14dd-4d21-94df-2cac5ed393f4.svg",
    "https://media.brand.dev/a09a7498-1c4b-4a24-9554-dd6c7ea07c0a.png",
  ], // enterpriseproducts.com
  [
    "https://media.brand.dev/5e52cc50-cac8-435f-ac62-26565f0d5bbd.svg",
    "https://media.brand.dev/1f4cf38f-e3b7-4b42-bfd1-534926109b7e.png",
  ], // erieinsurance.com
  [
    "https://media.brand.dev/008e12a3-3301-4b8e-b18d-f123e48559a9.svg",
    "https://media.brand.dev/0e5cd678-dcd5-4fbd-8a59-644aadf2fede.png",
  ], // exeloncorp.com
  [
    "https://media.brand.dev/22247a8e-16c0-4c26-a7e9-667d79e05631.png",
    "https://media.brand.dev/7eeedfb7-c1de-43aa-80a2-8c02364f5d20.png",
  ], // expeditors.com
  [
    "https://media.brand.dev/88ab2d96-d9f1-4fea-9800-c0abb6b591d7.png",
    "https://media.brand.dev/67e40a0e-29d8-4288-ba11-e2cdb6bfe347.png",
  ], // fanniemae.com
  [
    "https://media.brand.dev/2cbd383b-aa02-455c-a45f-d686bc3af434.png",
    "https://media.brand.dev/3d3889e5-5587-4995-8359-970d5b3b963d.svg",
  ], // farmers.com
  [
    "https://media.brand.dev/35b2795f-8c8e-4ebc-bd02-a1a9928af9ad.svg",
    "https://media.brand.dev/a98cd7c7-8e31-43f3-99ce-5fcd7d6a6ecc.png",
  ], // ferguson.com
  [
    "https://media.brand.dev/24758cd0-a1b2-4707-b2f1-ef3aa6a4dec6.png",
    "https://media.brand.dev/ecb0b779-ccb4-4085-9d8c-582ec109e91e.jpg",
  ], // fluor.com
  [
    "https://media.brand.dev/1c05967c-7905-4dfa-93fb-ab380f1c0ca0.png",
    "https://media.brand.dev/4bfdcd16-cd95-4463-8b1b-276f07bb7ab2.png",
  ], // fnf.com
  [
    "https://media.brand.dev/ff122d99-f7a1-4bbf-b4af-260f4e388361.svg",
    "https://media.brand.dev/d79597d8-1ca0-451f-a75e-69703688ed71.png",
  ], // footlocker.com
  [
    "https://media.brand.dev/ad2c194b-b286-4fc5-af0b-ce692f5f2c7e.svg",
    "https://media.brand.dev/f387daef-fa5b-44ac-b592-c1f916c0000d.png",
  ], // fortinet.com
  [
    "https://media.brand.dev/8660ce4a-d509-43f3-b8b1-d4531fc76590.svg",
    "https://media.brand.dev/c1fa028a-18b5-43eb-a86c-693bc02d5247.png",
  ], // gevernova.com
  [
    "https://media.brand.dev/836f8567-ad40-4709-8453-c2b21042b833.svg",
    "https://media.brand.dev/955e21f1-19c9-4788-a9e3-35ccf89df73a.png",
  ], // gitlab.com
  [
    "https://media.brand.dev/9d0e283c-c7d7-4bba-a634-76e412433163.svg",
    "https://media.brand.dev/69a9ceaa-806d-4551-ba24-6d8ec1f54e91.webp",
  ], // globalp.com
  [
    "https://media.brand.dev/a2439933-da4d-41f4-9c24-37d457a918e2.svg",
    "https://media.brand.dev/8478f5ed-47d8-4a4f-9ef9-1d25d88753cc.png",
  ], // globalpaymentsinc.com
  [
    "https://media.brand.dev/8933c4cc-fb08-4759-ba55-3a3f36be14af.svg",
    "https://media.brand.dev/a79a767c-65a9-4a89-a663-5eb49124ecc4.jpg",
  ], // google.com
  [
    "https://media.brand.dev/1d784c0b-580c-4abd-832b-7e6e29921201.svg",
    "https://media.brand.dev/7c7be908-fa0d-4659-bc9a-b7b5057c62a8.png",
  ], // grainger.com
  [
    "https://media.brand.dev/cb296608-3687-4cfb-9fb2-965bc71d4506.svg",
    "https://media.brand.dev/7ab0fc6e-6f1e-4e80-94d5-2acefc0d8992.svg",
  ], // graphicpkg.com
  [
    "https://media.brand.dev/ea8640c4-4178-4049-bf63-663ef7e9f03e.png",
    "https://media.brand.dev/b625f501-d364-4994-be1f-549d7f0e953f.png",
  ], // guardianlife.com
  [
    "https://media.brand.dev/b87c286e-199f-4a05-9735-04ea9b9abf2a.svg",
    "https://media.brand.dev/a7d6c899-3a99-473f-9563-583eac31ff7d.png",
  ], // halliburton.com
  [
    "https://media.brand.dev/703edf44-7e73-4a71-905f-a9b719b8880a.svg",
    "https://media.brand.dev/0a459c87-a2c6-45ef-8cd3-a3417cf6b070.png",
  ], // henryschein.com
  [
    "https://media.brand.dev/0808badc-cba5-44da-9fff-66f3e60adc2c.svg",
    "https://media.brand.dev/9c5a9708-a8e8-453c-8fc7-b187b99bbfac.svg",
  ], // honeywell.com
  [
    "https://media.brand.dev/cfba4ffb-c149-494b-83c6-a08b4a31ed9b.png",
    "https://media.brand.dev/39792a0d-1e1b-4b91-83cc-7f1607a52765.png",
  ], // interactivebrokers.com
  [
    "https://media.brand.dev/cfd74776-5463-4bcf-87bc-6ec8431b978b.svg",
    "https://media.brand.dev/72373893-ab4e-41d5-ad1e-b299b10caded.png",
  ], // internationalpaper.com
  [
    "https://media.brand.dev/69c344ad-408e-4ef6-a21c-7399b69a66e9.png",
    "https://media.brand.dev/85fa31b1-3142-457c-bcbc-035a3a83ccaa.png",
  ], // interpublic.com
  [
    "https://media.brand.dev/9f7824ba-bcd7-4ce2-83f2-8b4cb841d6c2.svg",
    "https://media.brand.dev/88594e97-1cfa-42ac-a3ec-22692432434a.png",
  ], // intuit.com
  [
    "https://media.brand.dev/e0cbcecb-92db-44c2-b71a-841e6dbb4128.svg",
    "https://media.brand.dev/a43f699a-4347-4cc6-ad4a-83d610fc34ed.png",
  ], // intuitive.com
  [
    "https://media.brand.dev/37b93488-6f16-4fe6-b45a-fbe6f1ce0495.svg",
    "https://media.brand.dev/5a95d9e5-7a4a-4d74-ae4d-893e813af8f8.png",
  ], // iqvia.com
  [
    "https://media.brand.dev/1e745a55-5deb-4898-97d1-579e5538306b.svg",
    "https://media.brand.dev/d33b22e2-9c73-4dbb-b8a6-4e14cb34b451.png",
  ], // ivanti.com
  [
    "https://media.brand.dev/d6912ee2-f178-4049-b1f3-a756527f5b02.svg",
    "https://media.brand.dev/2a8458e1-d200-4320-99e6-557cfde90fcb.png",
  ], // jabil.com
  [
    "https://media.brand.dev/a38d4f50-00d2-428a-9578-9a1f41addb2a.svg",
    "https://media.brand.dev/694a503a-bfdb-4629-87a3-e946b572edb7.png",
  ], // jacobs.com
  [
    "https://media.brand.dev/7db0f46c-c3a2-4336-8abb-18c9a5fb64f9.png",
    "https://media.brand.dev/82a9c279-dfff-4ad6-ab1b-72cf387630ef.png",
  ], // jbhunt.com
  [
    "https://media.brand.dev/4b094e50-a75d-45ee-993a-331190b8a586.svg",
    "https://media.brand.dev/c40713d3-42fb-4d65-8259-7477da7764c8.svg",
  ], // jefferies.com
  [
    "https://media.brand.dev/65a14292-6d88-4433-a4f0-8159389e7be4.svg",
    "https://media.brand.dev/66e44f81-f6ab-4fdc-92e6-92b93e057898.png",
  ], // jpmorganchase.com
  [
    "https://media.brand.dev/27c24a95-3a49-4c19-bdf5-0451eb9aa86e.svg",
    "https://media.brand.dev/b1f16cd6-0085-46bd-a04f-fc1845fc4dfb.png",
  ], // kenvue.com
  [
    "https://media.brand.dev/792f7c8a-4ecb-49fa-9ab1-da4f1fe00df3.png",
    "https://media.brand.dev/4201b27e-6e67-4af6-885c-7d50327cd037.png",
  ], // keurigdrpepper.com
  [
    "https://media.brand.dev/0f90a84b-2c34-4305-bf59-58b3824a4404.svg",
    "https://media.brand.dev/4c5bf043-acb8-44a6-a803-daec0c9cab42.png",
  ], // kimberly-clark.com
  [
    "https://media.brand.dev/6b90073e-eada-44e4-b85a-d2221e58cbd8.png",
    "https://media.brand.dev/4a2fe698-d208-4940-b0cb-6954ac57f678.svg",
  ], // kindermorgan.com
  [
    "https://media.brand.dev/e759b478-8365-49c2-b6b0-70167dc0177d.svg",
    "https://media.brand.dev/b43a51bc-78f8-4402-ab23-157737927dd6.png",
  ], // kkr.com
  [
    "https://media.brand.dev/baa8968b-23fb-4134-926e-c6c3ade64c57.svg",
    "https://media.brand.dev/b84375eb-8e30-48da-8360-ce574c5157ad.png",
  ], // kyndryl.com
  [
    "https://media.brand.dev/f128c9f6-55ec-4222-a020-56d68d62ff94.svg",
    "https://media.brand.dev/c90374ef-a2f4-4a62-9078-05e4bbddfa34.png",
  ], // l3harris.com
  [
    "https://media.brand.dev/430dde7f-486e-47f3-a233-a9c248b25b3d.png",
    "https://media.brand.dev/bc1cb425-e5a9-4e29-86d2-ee049142cf5d.png",
  ], // lamresearch.com
  [
    "https://media.brand.dev/26278f1f-353d-400e-a4c7-d9ca56bc83e5.svg",
    "https://media.brand.dev/95886389-9ad0-4b50-ae98-7520f7af4e75.png",
  ], // leidos.com
  [
    "https://media.brand.dev/3e93b27b-00d8-4f29-8229-845ff508a70f.svg",
    "https://media.brand.dev/1ba723d8-ccef-4ad9-9ae9-e3cb4ae02b2a.png",
  ], // lincolnfinancial.com
  [
    "https://media.brand.dev/46881ab8-a60d-4043-b2f9-9cc0c732f985.svg",
    "https://media.brand.dev/d4918f82-1885-421f-b5cb-512cf5c6cb1d.png",
  ], // linear.app
  [
    "https://media.brand.dev/ea3c186b-d90d-4b8e-bfe7-81a4c77eff2e.svg",
    "https://media.brand.dev/c36bbcaa-33b0-4097-98cb-96fc69f2cae7.png",
  ], // lithiadriveway.com
  [
    "https://media.brand.dev/56e8cd5d-e915-4d73-9f8f-4ebdc32f187b.png",
    "https://media.brand.dev/3d2b4e8e-7c40-4db6-87aa-85697500467e.png",
  ], // lkqcorp.com
  [
    "https://media.brand.dev/03c01c2f-60c3-4ce4-8e35-ffe38f8c8a07.png",
    "https://media.brand.dev/2211dca8-751a-4225-94f8-aa65c44e6f57.png",
  ], // lpl.com
  [
    "https://media.brand.dev/a6c6e842-94d4-48c1-a493-2beb87cc239d.svg",
    "https://media.brand.dev/f95eb041-c510-4eea-b66a-11d5415d02c6.png",
  ], // lumen.com
  [
    "https://media.brand.dev/873f9f64-e8dd-4a42-8398-cb13d8c96939.svg",
    "https://media.brand.dev/ad0418d6-e93f-4bcc-b0ad-470990e98f7b.png",
  ], // macysinc.com
  [
    "https://media.brand.dev/1983009e-51fa-47e6-b3f9-2d468ffcb264.svg",
    "https://media.brand.dev/36f722fe-6c18-4fa2-809c-1787924ad748.svg",
  ], // manpowergroup.com
  [
    "https://media.brand.dev/8e0109a5-ec38-446e-aefd-bb66e89281e9.svg",
    "https://media.brand.dev/9c2efcb5-bcdf-4aac-92fc-a8c2f02abd8f.png",
  ], // mckesson.com
  [
    "https://media.brand.dev/21627c33-4843-4d70-acf2-b55d12aefa20.svg",
    "https://media.brand.dev/79beb8b7-e8d7-43ff-864b-869ae131bf13.png",
  ], // merck.com
  [
    "https://media.brand.dev/2a36236b-affb-4792-9251-e7dda308fe99.svg",
    "https://media.brand.dev/ddfd3291-f876-4ac5-9c8d-9364282b77de.png",
  ], // meta.com
  [
    "https://media.brand.dev/f3ef87f3-d4b9-47b3-9fd8-b9a4311ae59a.svg",
    "https://media.brand.dev/43a4122e-2509-4e1e-8229-f8268f3d2290.png",
  ], // micron.com
  [
    "https://media.brand.dev/50fd1c3a-72ab-41dd-9d32-ac07e91a974a.png",
    "https://media.brand.dev/c2f5495c-6761-4279-b9dd-495d6ce0ca16.png",
  ], // molinahealthcare.com
  [
    "https://media.brand.dev/049de531-7d11-402e-b832-b81947212dbc.svg",
    "https://media.brand.dev/10890387-3477-49c0-a597-d2251b878d32.png",
  ], // morganstanley.com
  [
    "https://media.brand.dev/a9ee84f6-d481-403c-907b-6867eac68f99.svg",
    "https://media.brand.dev/1f03014b-4f4c-4c39-bdf6-a6c3de435c37.png",
  ], // mtb.com
  [
    "https://media.brand.dev/1ad15237-2bfc-4e09-b414-26a50d7fe4a7.svg",
    "https://media.brand.dev/f1bede9a-7af3-4ce3-b2ee-77575d42b90a.svg",
  ], // n-able.com
  [
    "https://media.brand.dev/e8544dbb-41fe-4c78-8115-864009879333.svg",
    "https://media.brand.dev/6a686d32-f7f3-4c11-8de4-e8e6438c6560.png",
  ], // nordstrom.com
  [
    "https://media.brand.dev/909792b7-96bf-47c8-8bcf-a7b525aced32.svg",
    "https://media.brand.dev/ab5d26fe-cbfa-4a13-bafd-a52550982838.png",
  ], // norfolksouthern.com
  [
    "https://media.brand.dev/e00db529-e48e-445d-a006-8da714a226a3.svg",
    "https://media.brand.dev/50685812-ad7e-40e0-a82b-e6d63630d2f2.png",
  ], // northropgrumman.com
  [
    "https://media.brand.dev/3ba61ec8-8dad-422e-8e73-6eae8627716f.svg",
    "https://media.brand.dev/01a6639f-e1fe-4f8f-8b4f-4362d230ac0a.svg",
  ], // northwesternmutual.com
  [
    "https://media.brand.dev/839e7cb8-0576-4b4d-9a2d-c6de0ce65689.png",
    "https://media.brand.dev/7a4fb3aa-d8d2-454a-a2f0-59217b146d5f.png",
  ], // nucor.com
  [
    "https://media.brand.dev/8bac9ad6-94b3-4035-92c3-1bf1f571b15e.svg",
    "https://media.brand.dev/52fdca3b-ee9c-45fe-b10f-753a6fdffd7e.svg",
  ], // okta.com
  [
    "https://media.brand.dev/6523d108-1749-4da0-b3f0-c93a3169948e.png",
    "https://media.brand.dev/389c8555-51ea-4432-b967-2ab608b368c9.png",
  ], // oldrepublic.com
  [
    "https://media.brand.dev/b7dbcdc0-4cc9-4668-94ff-97df225d6767.png",
    "https://media.brand.dev/f3dee8ca-8a55-420e-b328-952203830bed.webp",
  ], // omnicomgroup.com
  [
    "https://media.brand.dev/c32688d5-f72d-4c30-a0af-40b8422c371b.png",
    "https://media.brand.dev/61a8fe96-b984-4fcf-9d09-4edf5b1cec43.png",
  ], // oneok.com
  [
    "https://media.brand.dev/e6a685cb-ebde-4e53-a035-265ff36cf272.webp",
    "https://media.brand.dev/fc1713e9-29a9-423b-8853-bb50c7b8bdea.webp",
  ], // owens-minor.com
  [
    "https://media.brand.dev/37b683c8-5c16-4a95-b898-abcc0d295e01.png",
    "https://media.brand.dev/177244b4-fd11-4ecb-8712-fe2288f81d4c.png",
  ], // packagingcorp.com
  [
    "https://media.brand.dev/33187881-1599-4d69-9cb3-d5c86a21ddac.svg",
    "https://media.brand.dev/56ba9024-861a-4ce6-94b6-026ae78af759.svg",
  ], // paloaltonetworks.com
  [
    "https://media.brand.dev/d24ed39b-3e1f-462c-9bc9-16b851fcbd48.png",
    "https://media.brand.dev/2fd3c81e-c82f-4313-b7d8-5ce66c52c9a9.png",
  ], // parpacific.com
  [
    "https://media.brand.dev/0919e3ee-17ae-4853-868f-ca984a032a1a.svg",
    "https://media.brand.dev/ffd8a13e-6e15-4c33-ae09-fc221aa9d44a.png",
  ], // perforce.com
  [
    "https://media.brand.dev/74996855-3911-4587-b8d5-6b789a0c454a.svg",
    "https://media.brand.dev/ac1c0d94-a2f4-45be-aeea-c009687948ef.png",
  ], // plains.com
  [
    "https://media.brand.dev/1caa9f7b-6bb8-4669-9487-af1a556fd2bd.svg",
    "https://media.brand.dev/3e12ce8e-43b5-42ea-9c0c-d64b3e20c066.png",
  ], // pmi.com
  [
    "https://media.brand.dev/bd253872-b114-4e74-a1ae-4686b5b34bf1.svg",
    "https://media.brand.dev/55d7c85f-7640-4651-9f72-2e76fe24385f.png",
  ], // pornhub.com
  [
    "https://media.brand.dev/0222f548-0952-4d47-bd34-742fa587aea3.svg",
    "https://media.brand.dev/f797466e-75a0-4d41-8baf-cd6f21c805a7.svg",
  ], // progressive.com
  [
    "https://media.brand.dev/def5f6e9-60d6-403a-aa6f-99eb12d709c8.svg",
    "https://media.brand.dev/7ea4a213-5e27-4d4a-8e93-e8c1d941972a.png",
  ], // prudential.com
  [
    "https://media.brand.dev/62939b4e-1fe9-4ea9-acb3-b9a550ba9543.svg",
    "https://media.brand.dev/7bf99728-2a0d-439b-8073-b1de34124fa5.png",
  ], // regions.com
  [
    "https://media.brand.dev/7734d8f9-2d5f-4472-816e-6eb1b0678c0a.svg",
    "https://media.brand.dev/64c21ddf-7b7f-4954-9bfd-519f05c4c6ca.png",
  ], // reliance.com
  [
    "https://media.brand.dev/4fbe313f-e57e-436d-9141-9db1c44d6a89.svg",
    "https://media.brand.dev/306894eb-6571-4f9e-b738-c3694e9ba32e.png",
  ], // rentman.io
  [
    "https://media.brand.dev/4b6aa8a2-c37d-4b7e-9c5c-81a8dcf01f45.svg",
    "https://media.brand.dev/d117cb34-2434-4978-9cbb-6f51d65bc5c7.png",
  ], // republicservices.com
  [
    "https://media.brand.dev/4631db48-2026-450d-8b6f-f2f8719e40aa.svg",
    "https://media.brand.dev/c4271a53-047f-47ad-8fd8-b6072e72960c.jpg",
  ], // rockwellautomation.com
  [
    "https://media.brand.dev/859f6a6b-d7b2-4ea6-9c12-e36d9ade28cd.svg",
    "https://media.brand.dev/3a69d5a6-ed18-4046-8bbc-5a28cbbac29d.png",
  ], // rossstores.com
  [
    "https://media.brand.dev/194f0064-d391-4441-a2f8-48100a96d739.svg",
    "https://media.brand.dev/51445415-f4a0-4c7d-923c-e2a3edafc4b0.png",
  ], // rtx.com
  [
    "https://media.brand.dev/cbdcbe42-77c9-4b50-8fb9-819d0182a3a7.svg",
    "https://media.brand.dev/0c7a63f0-3fa3-4258-af77-a1ca473e4551.svg",
  ], // securian.com
  [
    "https://media.brand.dev/bdd862d8-61df-4ee8-893d-ad605d7501bc.svg",
    "https://media.brand.dev/e0d4ddc8-0f09-4612-80d7-95d764258451.png",
  ], // skechers.com
  [
    "https://media.brand.dev/9ec1e86a-62f6-478a-b548-425dc4d1f4fe.svg",
    "https://media.brand.dev/a4c9d301-7cfb-4052-90b9-fb815bc913e7.svg",
  ], // solventum.com
  [
    "https://media.brand.dev/551339a4-9ffa-43dd-9e54-8b5264e46dc5.svg",
    "https://media.brand.dev/12e98dd9-b259-4a83-b509-18fba77ed26a.png",
  ], // sonicwall.com
  [
    "https://media.brand.dev/c1de60c7-95b2-433d-be71-2e9a91c9beb3.png",
    "https://media.brand.dev/f7a86a3a-3590-40b4-858d-bdeaf453a213.png",
  ], // soundchecklive.io
  [
    "https://media.brand.dev/71f862a5-d5c7-4aed-9e86-dfda78be9ecb.svg",
    "https://media.brand.dev/187307ad-f9f9-4212-baac-5ef1f435f806.png",
  ], // spotio.com
  [
    "https://media.brand.dev/c2c59545-10e4-4993-a7a4-c2d6166cb021.svg",
    "https://media.brand.dev/d797dfb5-4539-4bd4-ae6e-dad741c94b05.png",
  ], // stonex.com
  [
    "https://media.brand.dev/c676103d-f1fc-4b4a-a9ea-c4a9f2c2eef1.png",
    "https://media.brand.dev/b3f6d836-21b4-48f4-8094-1af4f47252bd.png",
  ], // synchrony.com
  [
    "https://media.brand.dev/94e57502-451d-4bcd-a742-172dea07d581.svg",
    "https://media.brand.dev/793a60f6-ce3d-40db-a8fb-fbca43c40593.svg",
  ], // synmax.com
  [
    "https://media.brand.dev/6543ad2d-acad-4705-95de-b1c0f930686d.svg",
    "https://media.brand.dev/fb625901-094a-4e14-9639-eaa2e81be89f.png",
  ], // taylormorrison.com
  [
    "https://media.brand.dev/67960f59-01c6-4be9-815c-eee4b637b28f.svg",
    "https://media.brand.dev/ea25572b-bada-4482-99d7-fd65d5dde277.jpg",
  ], // thehersheycompany.com
  [
    "https://media.brand.dev/7ee6375f-b573-4f5e-8251-47d3bf9f1fe4.svg",
    "https://media.brand.dev/ad8b57fe-2364-4eaf-9613-b4b2710ae1d5.svg",
  ], // thrivent.com
  [
    "https://media.brand.dev/56fb0212-da42-467d-9bbc-bb978b342177.svg",
    "https://media.brand.dev/00a675ea-f08b-4034-8f39-5a2e6f96fda5.png",
  ], // tollbrothers.com
  [
    "https://media.brand.dev/6ba756eb-2834-4d21-85fd-eeea20cfa5e4.jpg",
    "https://media.brand.dev/efe5369b-8b9e-4ca9-ad36-2676042a0469.png",
  ], // transdigm.com
  [
    "https://media.brand.dev/2ef058f6-0f7f-4cee-b68f-6841b1c65027.svg",
    "https://media.brand.dev/828624da-8383-44bd-8431-4c38415ad163.png",
  ], // travelers.com
  [
    "https://media.brand.dev/5c05c6d9-0ad5-4202-b669-e72c7621d8e5.jpg",
    "https://media.brand.dev/7dcb2cf3-381c-4d16-908c-f51a51c0e73c.webp",
  ], // truckpacker.com
  [
    "https://media.brand.dev/cd044856-a258-4881-ab22-e42603634185.svg",
    "https://media.brand.dev/e4b249e9-01a8-4765-947b-8c2fb7f59e21.png",
  ], // unitedrentals.com
  [
    "https://media.brand.dev/63ad9f45-7916-465d-8704-cc9be1442e42.svg",
    "https://media.brand.dev/a263628f-7f7b-4f4d-9d7f-2c708355f8b5.jpg",
  ], // usbank.com
  [
    "https://media.brand.dev/e98e09af-878d-40d1-8a09-e087c22f3a26.svg",
    "https://media.brand.dev/efcc78d7-7c0a-43a7-9b1e-0487437af59d.svg",
  ], // ussteel.com
  [
    "https://media.brand.dev/a02777a4-b5d5-495e-aa61-ff823faa45e0.svg",
    "https://media.brand.dev/08ce3f82-c490-4190-91d9-7ad7240f5af4.png",
  ], // vertiv.com
  [
    "https://media.brand.dev/38b01d4f-a81d-429c-a77e-05865fd1ec43.svg",
    "https://media.brand.dev/3137cfea-d64f-4bb8-bf65-f91b6b5874a6.png",
  ], // visa.com
  [
    "https://media.brand.dev/e55ef6be-a647-4829-8a1e-4c3bc1584d62.png",
    "https://media.brand.dev/1799adda-920f-44d7-aec9-e41a7ae8df52.png",
  ], // vistracorp.com
  [
    "https://media.brand.dev/dd43e2f5-20db-499c-b1e6-b77e4000c516.svg",
    "https://media.brand.dev/bf0360c8-8975-4d60-b6ef-deb40fe536b6.png",
  ], // voya.com
  [
    "https://media.brand.dev/9b517388-d23a-48c6-8530-a8d54a31ecea.png",
    "https://media.brand.dev/4a2c7797-389a-4051-ac00-d8f44da5b8af.png",
  ], // wellsfargo.com
  [
    "https://media.brand.dev/4210a78c-2360-45f7-b0bd-f39ab66225ea.svg",
    "https://media.brand.dev/131a26b5-7b8c-4dc6-99cf-bab5791d3107.png",
  ], // westlake.com
  [
    "https://media.brand.dev/3e3bfd80-4c05-42b3-92fe-b96a29e51001.jpg",
    "https://media.brand.dev/d99b24d4-7f72-4589-baf2-628ed2888d8c.png",
  ], // whirlpoolcorp.com
  [
    "https://media.brand.dev/bb7c476d-5ab3-4228-b8df-093c7da89ef8.svg",
    "https://media.brand.dev/85828e52-cdb7-4ecd-b79a-e589111783e4.png",
  ], // wm.com
  [
    "https://media.brand.dev/a5affa02-f048-446f-9e9e-857fded5b1d5.webp",
    "https://media.brand.dev/30daef69-228a-4e03-9ac1-5ee3696e31d1.png",
  ], // wso2.com
  [
    "https://media.brand.dev/933bc122-66fe-43a5-9bda-30a6f4328eca.svg",
    "https://media.brand.dev/0c85c6b8-0734-4649-ab26-5fa9fdd40eb0.png",
  ], // yahoo.com
  [
    "https://media.brand.dev/97c73ec8-959f-4ae1-bcb8-0b750655683b.svg",
    "https://media.brand.dev/37bf205d-3e3c-4373-b20f-371a10962dec.png",
  ], // yum.com
  [
    "https://media.brand.dev/38c2c3a0-f4a0-4b9a-9ba4-36295ad95f56.svg",
    "https://media.brand.dev/1efa9fd8-83b1-446b-a834-398ddf64e20c.png",
  ], // zoetis.com
]);

// Exact-domain display overrides for missing marks and illegible wordmarks.
// Only reviewed images, never URLs interpolated from a visitor's input.
// See docs/company-logos.md for the source of each local brand asset.
export const REVIEWED_ICONS: ReadonlyMap<string, string> = new Map([
  ["abc.xyz", "/company-icons/abc.xyz.jpg"],
  ["aboutschwab.com", "/company-icons/aboutschwab.com.png"],
  ["acculynx.com", "/company-icons/acculynx.com.png"],
  ["accumatica.com", "/company-icons/accumatica.com.png"],
  ["afginc.com", "/company-icons/afginc.com.jpg"],
  ["amd.com", "/company-icons/amd.com.png"],
  ["amfam.com", "/company-icons/amfam.com.png"],
  ["amgen.com", "/company-icons/amgen.com.png"],
  ["andersonsinc.com", "/company-icons/andersonsinc.com.png"],
  ["anthropic.com", "/company-icons/anthropic.com.png"],
  ["appliedmaterials.com", "/company-icons/appliedmaterials.com.png"],
  ["asburyauto.com", "/company-icons/asburyauto.com.png"],
  ["assurant.com", "/company-icons/assurant.com.png"],
  ["atlassian.com", "/company-icons/atlassian.com.png"],
  ["att.com", "/company-icons/att.com.png"],
  ["autoliv.com", "/company-icons/autoliv.com.png"],
  ["backonstageapp.com", "/company-icons/backonstageapp.com.png"],
  ["beyondtrust.com", "/company-icons/beyondtrust.com.png"],
  ["blackrock.com", "/company-icons/blackrock.com.png"],
  ["bms.com", "/company-icons/bms.com.png"],
  ["boeing.com", "/company-icons/boeing.com.png"],
  ["boomerindex.com", "/icon-192.png"],
  ["bromcom.com", "/company-icons/bromcom.com.png"],
  ["burlingtoninvestors.com", "/company-icons/burlingtoninvestors.com.png"],
  ["caseys.com", "/company-icons/caseys.com.png"],
  ["centene.com", "/company-icons/centene.com.png"],
  ["charter.com", "/company-icons/charter.com.png"],
  ["chatgpt.com", "/company-icons/chatgpt.com.png"],
  ["checkr.com", "/company-icons/checkr.com.png"],
  ["chsinc.com", "/company-icons/chsinc.com.png"],
  ["cintas.com", "/company-icons/cintas.com.png"],
  ["citizensbank.com", "https://media.brand.dev/d6567ef5-c520-4249-b161-5b0f351b75dd.png"],
  ["clerk.com", "/company-icons/clerk.com.png"],
  ["cloudflare.com", "/company-icons/cloudflare.com.png"],
  ["cmsenergy.com", "/company-icons/cmsenergy.com.jpg"],
  ["cognition.com", "/company-icons/cognition.com.png"],
  ["connectwise.com", "/company-icons/connectwise.com.jpg"],
  ["coreandmain.com", "/company-icons/coreandmain.com.png"],
  ["corebridgefinancial.com", "/company-icons/corebridgefinancial.com.png"],
  ["corporate.exxonmobil.com", "/company-icons/exxonmobil.com.png"],
  ["corteva.com", "/company-icons/corteva.com.png"],
  ["costco.com", "/company-icons/costco.com.png"],
  ["crunchbase.com", "/company-icons/crunchbase.com.png"],
  ["csx.com", "/company-icons/csx.com.jpg"],
  ["cursor.com", "/company-icons/cursor.com.png"],
  ["databricks.com", "/company-icons/databricks.com.png"],
  ["datadoghq.com", "/company-icons/datadoghq.com.png"],
  ["decathlon.fr", "/company-icons/decathlon.fr.png"],
  ["deepmind.google", "/company-icons/deepmind.google.png"],
  ["deere.com", "/company-icons/deere.com.png"],
  ["dickssportinggoods.com", "/company-icons/dickssportinggoods.com.png"],
  ["discover.com", "/company-icons/discover.com.png"],
  ["dovercorporation.com", "/company-icons/dovercorporation.com.png"],
  ["elcompanies.com", "/company-icons/elcompanies.com.png"],
  ["elevenlabs.io", "/company-icons/elevenlabs.io.png"],
  ["emcorgroup.com", "/company-icons/emcorgroup.com.png"],
  ["equinix.com", "https://media.brand.dev/d0755969-6246-414d-bcb9-d222429f55c5.png"],
  ["eversource.com", "/company-icons/eversource.com.png"],
  ["expediagroup.com", "/company-icons/expediagroup.com.png"],
  ["exxonmobil.com", "/company-icons/exxonmobil.com.png"],
  ["fastly.com", "/company-icons/fastly.com.png"],
  ["fcx.com", "/company-icons/fcx.com.png"],
  ["fidelity.com", "/company-icons/fidelity.com.png"],
  ["firstcitizens.com", "/company-icons/firstcitizens.com.png"],
  ["firstenergycorp.com", "/company-icons/firstenergycorp.com.png"],
  ["fisglobal.com", "/company-icons/fisglobal.com.png"],
  ["footlocker.com", "/company-icons/footlocker.com.png"],
  ["franklinresources.com", "/company-icons/franklinresources.com.png"],
  ["freddiemac.com", "/company-icons/freddiemac.com.png"],
  ["gites-de-france.com", "/company-icons/gites-de-france.com.png"],
  ["github.com", "/company-icons/github.com.png"],
  ["gitlab.com", "/company-icons/gitlab.com.png"],
  ["google.com", "/company-icons/google.com.png"],
  ["graybar.com", "/company-icons/graybar.com.png"],
  ["group1auto.com", "https://media.brand.dev/4905dca9-e65c-4d78-b1e3-b55e2c2e5a86.jpg"],
  ["grubmarket.com", "/company-icons/grubmarket.com.png"],
  ["guidewell.com", "/company-icons/guidewell.com.png"],
  ["gusto.com", "/company-icons/gusto.com.png"],
  ["harvey.ai", "/company-icons/harvey.ai.png"],
  ["helicone.ai", "/company-icons/helicone.ai.png"],
  ["hess.com", "/company-icons/hess.com.png"],
  ["howmet.com", "/company-icons/howmet.com.png"],
  ["hpe.com", "/company-icons/hpe.com.png"],
  ["huntington.com", "/company-icons/huntington.com.png"],
  ["ingrammicro.com", "/company-icons/ingrammicro.com.png"],
  ["ingredion.com", "/company-icons/ingredion.com.png"],
  ["jetblue.com", "/company-icons/jetblue.com.png"],
  ["jnj.com", "/company-icons/jnj.com.png"],
  ["key.com", "/company-icons/key.com.png"],
  ["kiewit.com", "/company-icons/kiewit.com.png"],
  ["kla.com", "/company-icons/kla.com.png"],
  ["labcorp.com", "/company-icons/labcorp.com.png"],
  ["landolakesinc.com", "/company-icons/landolakesinc.com.png"],
  ["langfuse.com", "/company-icons/langfuse.com.png"],
  ["lasso.io", "/company-icons/lasso.io.png"],
  ["lifestance.com", "/company-icons/lifestance.com.png"],
  ["lockheedmartin.com", "/company-icons/lockheedmartin.com.png"],
  ["loews.com", "https://media.brand.dev/3c0fde6c-1a22-4e8a-a3d0-3a6dbc5231cd.svg"],
  ["marshmclennan.com", "/company-icons/marshmclennan.com.png"],
  ["mastec.com", "/company-icons/mastec.com.png"],
  ["meta.com", "/company-icons/meta.com.jpg"],
  ["metlife.com", "https://media.brand.dev/0992ea6d-3835-44af-b2ea-2304dcb51548.png"],
  ["microsoft.com", "/company-icons/microsoft.com.png"],
  ["mintlify.com", "https://media.brand.dev/b5d2df1f-66b7-426e-8599-f1e835579436.png"],
  ["mistral.ai", "/company-icons/mistral.ai.png"],
  ["mongodb.com", "/company-icons/mongodb.com.png"],
  ["mutualofomaha.com", "/company-icons/mutualofomaha.com.png"],
  ["neogen.com", "/company-icons/neogen.com.png"],
  ["newrelic.com", "/company-icons/newrelic.com.png"],
  ["newscorp.com", "/company-icons/newscorp.com.jpg"],
  ["northwesternmutual.com", "/company-icons/northwesternmutual.com.png"],
  ["nvidia.com", "/company-icons/nvidia.com.png"],
  ["openai.com", "/company-icons/openai.com.png"],
  ["oshkoshcorp.com", "/company-icons/oshkoshcorp.com.png"],
  ["otis.com", "/company-icons/otis.com.png"],
  ["parker.com", "/company-icons/parker.com.png"],
  ["paypal.com", "/company-icons/paypal.com.png"],
  ["penskeautomotive.com", "https://media.brand.dev/a6e0b8e1-a626-46a7-9b04-c8a8c924347b.svg"],
  ["pepsico.com", "/company-icons/pepsico.com.png"],
  ["perplexity.ai", "/company-icons/perplexity.ai.png"],
  ["pfgc.com", "/company-icons/pfgc.com.png"],
  ["pgecorp.com", "/company-icons/pgecorp.com.png"],
  ["plaid.com", "/company-icons/plaid.com.png"],
  ["pultegroupinc.com", "/company-icons/pultegroupinc.com.png"],
  ["qualcomm.com", "/company-icons/qualcomm.com.png"],
  ["quantaservices.com", "/company-icons/quantaservices.com.png"],
  ["questdiagnostics.com", "/company-icons/questdiagnostics.com.png"],
  ["regeneron.com", "/company-icons/regeneron.com.png"],
  ["rigup.com", "/company-icons/rigup.com.png"],
  ["saic.com", "/company-icons/saic.com.png"],
  ["sentry.io", "/company-icons/sentry.io.png"],
  ["sherwin-williams.com", "/company-icons/sherwin-williams.com.png"],
  ["slack.com", "/company-icons/slack.com.png"],
  ["snowflake.com", "/company-icons/snowflake.com.png"],
  ["southerncompany.com", "/company-icons/southerncompany.com.png"],
  ["southwest.com", "/company-icons/southwest.com.png"],
  ["stanleyblackanddecker.com", "/company-icons/stanleyblackanddecker.com.png"],
  ["stripe.com", "/company-icons/stripe.com.png"],
  ["stryker.com", "/company-icons/stryker.com.png"],
  ["suno.com", "/company-icons/suno.com.png"],
  ["supermicro.com", "https://media.brand.dev/542366ce-87ae-4416-84f3-e6f7484829ec.svg"],
  ["tdsynnex.com", "/company-icons/tdsynnex.com.png"],
  ["tennisrecord.com", "/company-icons/tennisrecord.com.png"],
  ["thermofisher.com", "/company-icons/thermofisher.com.png"],
  ["ti.com", "/company-icons/ti.com.png"],
  ["together.ai", "/company-icons/together.ai.png"],
  ["tractorsupply.com", "/company-icons/tractorsupply.com.png"],
  ["trigger.dev", "/company-icons/trigger.dev.png"],
  ["truist.com", "/company-icons/truist.com.png"],
  ["unitedhealthgroup.com", "/company-icons/unitedhealthgroup.com.png"],
  ["usta.com", "/company-icons/usta.com.png"],
  ["xcelenergy.com", "/company-icons/xcelenergy.com.png"],
  ["xpo.com", "/company-icons/xpo.com.png"],
  ["zimmerbiomet.com", "https://media.brand.dev/41d0ea64-cf57-4e21-aed7-fb3985998288.jpg"],
]);

// Local alternatives for reports whose primary image lives on the saved brand host.
// Only these checked files may be used. Unknown domains never become asset URLs.
const FALLBACK_FILES = [
  "3m.com.png",
  "53.com.png",
  "aa.com.png",
  "abbott.com.png",
  "abbvie.com.jpg",
  "abm.com.png",
  "aboutcoupang.com.png",
  "acehardware.com.png",
  "acronis.com.png",
  "adm.com.jpg",
  "adobe.com.png",
  "adodb.org.png",
  "adp.com.png",
  "advanceautoparts.com.png",
  "advocateconstruction.com.jpg",
  "adyen.com.png",
  "aecom.com.jpg",
  "aep.com.png",
  "aes.com.png",
  "afd.de.png",
  "aflac.com.png",
  "agcocorp.com.png",
  "ahsay.com.png",
  "ai21.com.png",
  "aig.com.png",
  "airbnb.com.png",
  "airbyte.com.png",
  "airproducts.com.png",
  "ajg.com.jpg",
  "akamai.com.png",
  "alaskaair.com.png",
  "albertsonscompanies.com.png",
  "alcoa.com.png",
  "aleph-alpha.com.png",
  "algolia.com.png",
  "allenai.org.png",
  "allstate.com.png",
  "ally.com.png",
  "alticeusa.com.png",
  "altria.com.png",
  "amark.com.png",
  "amazon.com.png",
  "americanexpress.com.png",
  "americantower.com.png",
  "ameriprise.com.png",
  "amphenol.com.png",
  "amplitude.com.png",
  "analog.com.png",
  "angelone.in.png",
  "apacorp.com.png",
  "apollo.com.png",
  "apple.com.png",
  "aramark.com.png",
  "argoproj.github.io.png",
  "arista.com.png",
  "arkocorp.com.png",
  "arrow.com.png",
  "arte.tv.png",
  "asana.com.png",
  "ashbyhq.com.png",
  "auto-owners.com.png",
  "autonation.com.png",
  "autozone.com.png",
  "averydennison.com.png",
  "avisbudgetgroup.com.png",
  "avnet.com.png",
  "bakerhughes.com.png",
  "ball.com.png",
  "bankofamerica.com.png",
  "barracuda.com.png",
  "baxter.com.png",
  "bd.com.png",
  "benchling.com.png",
  "berkley.com.png",
  "berkshirehathaway.com.png",
  "berri.ai.png",
  "berryglobal.com.jpg",
  "bestbuy.com.png",
  "bf.st.png",
  "bfl.ai.png",
  "biogen.com.jpg",
  "bjs.com.png",
  "blackstone.com.png",
  "bldr.com.png",
  "blizzard.com.png",
  "block.xyz.png",
  "bluevariables.com.png",
  "bny.com.png",
  "bookingholdings.com.png",
  "boozallen.com.png",
  "borgwarner.com.png",
  "bostonscientific.com.png",
  "box.com.png",
  "braze.com.png",
  "breached.st.png",
  "brex.com.png",
  "brightspringhealth.com.png",
  "broadcom.com.png",
  "caci.com.png",
  "caesars.com.png",
  "capitalone.com.png",
  "cardinalhealth.com.png",
  "careers360.com.png",
  "carmax.com.jpg",
  "carrier.com.png",
  "carvana.com.png",
  "caterpillar.com.png",
  "cbrands.com.jpg",
  "cbre.com.png",
  "ccijp.fr.png",
  "cdw.com.png",
  "celanese.com.png",
  "cencora.com.jpg",
  "centerpointenergy.com.png",
  "cerebras.ai.png",
  "character.ai.png",
  "checkpoint.com.png",
  "cheniere.com.png",
  "chess.com.png",
  "chevron.com.png",
  "chewy.com.png",
  "chipotle.com.png",
  "chrobinson.com.png",
  "chs.net.png",
  "cinfin.com.png",
  "circleci.com.png",
  "cisco.com.png",
  "citigroup.com.png",
  "citizensbank.com.png",
  "citrix.com.png",
  "claris.com.png",
  "clevelandcliffs.com.png",
  "cmc.com.jpg",
  "coca-colacompany.com.png",
  "cockroachlabs.com.png",
  "cognizant.com.png",
  "cohere.com.png",
  "coinbase.com.png",
  "colgatepalmolive.com.png",
  "collabora.com.png",
  "comcast.com.png",
  "conagrabrands.com.png",
  "concentrix.com.png",
  "conedison.com.png",
  "confluent.io.png",
  "conocophillips.com.png",
  "constellationenergy.com.png",
  "corning.com.png",
  "crowdstrike.com.png",
  "crowncork.com.png",
  "cummins.com.png",
  "cvshealth.com.png",
  "cyrusone.com.png",
  "dana.com.png",
  "danaher.com.png",
  "danfoss.com.png",
  "darden.com.jpg",
  "davita.com.png",
  "deel.com.png",
  "deepseek.com.png",
  "delekus.com.png",
  "delltechnologies.com.png",
  "delta.com.png",
  "devonenergy.com.png",
  "diamondbackenergy.com.jpg",
  "digitalocean.com.png",
  "docker.com.png",
  "docusign.com.png",
  "dollargeneral.com.png",
  "dollartree.com.png",
  "dominionenergy.com.png",
  "doordash.com.png",
  "doublecounter.gg.png",
  "dow.com.png",
  "drata.com.png",
  "drhorton.com.png",
  "dropbox.com.png",
  "dteenergy.com.png",
  "duke-energy.com.png",
  "dupont.com.png",
  "dxc.technology.png",
  "ea.com.png",
  "eastman.com.png",
  "ebay.com.png",
  "echostar.com.png",
  "ecolab.com.png",
  "edisoninvestor.com.png",
  "edwardjones.com.png",
  "eg-secure.co.jp.png",
  "elastic.co.png",
  "elevancehealth.com.png",
  "emerson.com.png",
  "endeavorco.com.jpg",
  "energytransfer.com.png",
  "engini.ai.png",
  "entergy.com.png",
  "enterpriseproducts.com.png",
  "eogresources.com.png",
  "equinix.com.png",
  "equipmentshare.com.png",
  "equitableholdings.com.png",
  "erieinsurance.com.png",
  "exeloncorp.com.png",
  "expeditors.com.png",
  "f5.com.png",
  "faire.com.png",
  "fanniemae.com.png",
  "fareejo.com.png",
  "farmers.com.png",
  "fastenal.com.png",
  "fedex.com.png",
  "ferguson.com.png",
  "figma.com.png",
  "firecrawl.dev.png",
  "fireworks.ai.png",
  "fiserv.com.png",
  "five9.com.png",
  "fivetran.com.png",
  "flexport.com.png",
  "flocksafety.com.png",
  "fluor.com.png",
  "fm.com.png",
  "fnatic.com.png",
  "fnf.com.png",
  "ford.com.jpg",
  "fortinet.com.png",
  "foxcorporation.com.png",
  "fullstory.com.png",
  "gapinc.com.png",
  "gd.com.png",
  "ge.com.png",
  "gehealthcare.com.png",
  "generalmills.com.png",
  "genesishealthclubs.com.png",
  "genpt.com.png",
  "gevernova.com.png",
  "gilead.com.png",
  "ginkgobioworks.com.png",
  "glean.com.png",
  "globalp.com.png",
  "globalpaymentsinc.com.jpg",
  "gm.com.png",
  "goatgroup.com.png",
  "goldmansachs.com.png",
  "goodyear.com.png",
  "grafana.com.png",
  "grainger.com.png",
  "graphicpkg.com.png",
  "groq.com.png",
  "group1auto.com.png",
  "groww.in.png",
  "guardianlife.com.png",
  "gxo.com.png",
  "halliburton.com.png",
  "harvard.edu.png",
  "hashicorp.com.png",
  "hcahealthcare.com.png",
  "henryschein.com.png",
  "hertz.com.png",
  "hfsinclair.com.png",
  "hii.com.png",
  "hilton.com.png",
  "hioscar.com.png",
  "homedepot.com.png",
  "honeywell.com.png",
  "hormelfoods.com.png",
  "hp.com.png",
  "hubspot.com.png",
  "huggingface.co.png",
  "humagined.ai.png",
  "humana.com.png",
  "ibc.com.png",
  "ibm.com.png",
  "ice.com.png",
  "ideogram.ai.png",
  "ielp.com.png",
  "iff.com.png",
  "inflection.ai.png",
  "insight.com.png",
  "instacart.com.png",
  "instagram.com.png",
  "intel.com.png",
  "interactivebrokers.com.png",
  "intercom.com.png",
  "internationalpaper.com.png",
  "interpublic.com.png",
  "intuit.com.png",
  "intuitive.com.jpg",
  "iqvia.com.png",
  "ironcladapp.com.png",
  "itw.com.png",
  "ivanti.com.png",
  "jabil.com.png",
  "jacobs.com.png",
  "jbhunt.com.png",
  "jefferies.com.png",
  "jetbrains.com.png",
  "jfrog.com.png",
  "jll.com.png",
  "jmsmucker.com.png",
  "jpmorganchase.com.jpg",
  "kbr.com.png",
  "kellanova.com.png",
  "kenvue.com.png",
  "keurigdrpepper.com.png",
  "kimberly-clark.com.png",
  "kindermorgan.com.png",
  "kkr.com.png",
  "kohls.com.png",
  "kraftheinzcompany.com.png",
  "kyndryl.com.png",
  "l3harris.com.jpg",
  "lamresearch.com.png",
  "lassuranceretraite.fr.png",
  "launchdarkly.com.png",
  "lear.com.png",
  "leidos.com.png",
  "lennar.com.png",
  "libertymutual.com.png",
  "liferay.com.png",
  "lilly.com.png",
  "lincolnfinancial.com.png",
  "linear.app.jpg",
  "lithiadriveway.com.png",
  "livenationentertainment.com.png",
  "lkqcorp.com.png",
  "loews.com.png",
  "lowes.com.png",
  "lpl.com.png",
  "lululemon.com.png",
  "lumalabs.ai.png",
  "lumen.com.png",
  "macysinc.com.png",
  "mailchimp.com.png",
  "manpowergroup.com.png",
  "marathonpetroleum.com.png",
  "marriott.com.png",
  "masco.com.png",
  "massmutual.com.png",
  "mastercard.com.png",
  "mcdonalds.com.png",
  "mckesson.com.png",
  "medela.com.png",
  "meesho.com.png",
  "merck.com.png",
  "metlife.com.png",
  "mgmresorts.com.png",
  "microchip.com.png",
  "micron.com.png",
  "midjourney.com.png",
  "mikrotik.com.png",
  "mintlify.com.png",
  "mitel.com.png",
  "mixpanel.com.png",
  "mklgroup.com.png",
  "modal.com.jpg",
  "mohawkind.com.png",
  "molinahealthcare.com.png",
  "molsoncoors.com.png",
  "mondelezinternational.com.png",
  "monsterbevcorp.com.png",
  "morganstanley.com.jpg",
  "mosaicco.com.png",
  "motorolasolutions.com.png",
  "mtb.com.png",
  "mulesoft.com.png",
  "murphyusa.com.png",
  "n-able.com.png",
  "nationwide.com.png",
  "neon.tech.png",
  "nestle.com.jpg",
  "netflix.com.png",
  "netlify.com.png",
  "newellbrands.com.png",
  "newmont.com.png",
  "newyorklife.com.png",
  "nexteraenergy.com.png",
  "nike.com.png",
  "nordstrom.com.png",
  "norfolksouthern.com.png",
  "northerntrust.com.png",
  "northropgrumman.com.png",
  "notion.so.png",
  "nov.com.png",
  "nrg.com.png",
  "nucor.com.png",
  "nvrinc.com.png",
  "oklo.com.jpg",
  "okta.com.png",
  "oldrepublic.com.png",
  "omnicomgroup.com.png",
  "oneok.com.png",
  "onlyoffice.com.png",
  "opensea.io.png",
  "openwave.ai.png",
  "optimizely.com.png",
  "oracle.com.png",
  "oreillyauto.com.jpg",
  "organizedai.vip.jpg",
  "ovintiv.com.png",
  "owens-minor.com.png",
  "owenscorning.com.png",
  "oxy.com.png",
  "paccar.com.png",
  "pacificlife.com.png",
  "packagingcorp.com.png",
  "pagerduty.com.png",
  "paloaltonetworks.com.png",
  "paramount.com.png",
  "parkdentalpartners.com.png",
  "parpacific.com.jpg",
  "pbfenergy.com.png",
  "penskeautomotive.com.png",
  "perforce.com.png",
  "pfizer.com.png",
  "pginvestor.com.png",
  "phillips66.com.png",
  "pika.art.png",
  "pinecone.io.png",
  "pingidentity.com.png",
  "plains.com.png",
  "planetscale.com.png",
  "plex.tv.png",
  "pmi.com.png",
  "pnc.com.png",
  "podium.com.png",
  "poolside.ai.png",
  "pornhub.com.png",
  "posthog.com.png",
  "postholdings.com.jpg",
  "ppg.com.png",
  "pplweb.com.png",
  "principal.com.png",
  "progressive.com.png",
  "prologis.com.jpg",
  "proofable.me.png",
  "prudential.com.png",
  "pseg.com.png",
  "publix.com.png",
  "pvh.com.png",
  "quantum.com.png",
  "qvcgrp.com.png",
  "qxo.com.png",
  "rappi.com.png",
  "raymondjames.com.png",
  "razorpay.com.png",
  "reddit.com.png",
  "regions.com.png",
  "rejetto.com.png",
  "reliance.com.png",
  "render.com.png",
  "rentman.io.png",
  "replicate.com.jpg",
  "replit.com.png",
  "republicservices.com.png",
  "resend.com.png",
  "retool.com.png",
  "rgare.com.png",
  "rigetti.com.png",
  "rippling.com.png",
  "rockwellautomation.com.png",
  "rossstores.com.png",
  "rtx.com.png",
  "runpod.io.png",
  "runway.com.png",
  "runwayml.com.png",
  "rushenterprises.com.png",
  "ryder.com.png",
  "salesforce.com.png",
  "sands.com.png",
  "sanmina.com.png",
  "sap.com.png",
  "scale.com.png",
  "seaboardcorp.com.png",
  "securian.com.png",
  "segment.com.png",
  "sempra.com.png",
  "servicenow.com.png",
  "sharecare.com.png",
  "shipbob.com.png",
  "siemens.com.png",
  "sierra.ai.jpg",
  "signalwire.com.png",
  "siriusxm.com.png",
  "sixapart.jp.png",
  "skechers.com.png",
  "snyk.io.png",
  "solventum.com.png",
  "sonicautomotive.com.png",
  "sonicwall.com.png",
  "soundchecklive.io.png",
  "spartannash.com.png",
  "spasibosberbank.ru.png",
  "spglobal.com.png",
  "splunk.com.png",
  "spotio.com.png",
  "sprouts.com.png",
  "ssi.inc.png",
  "stability.ai.png",
  "starbucks.com.png",
  "statefarm.com.png",
  "statestreet.com.png",
  "steeldynamics.com.png",
  "stonex.com.png",
  "strapi.io.png",
  "supabase.com.png",
  "supermicro.com.png",
  "synchrony.com.png",
  "synmax.com.png",
  "synology.com.png",
  "sysco.com.png",
  "targaresources.com.png",
  "target.com.png",
  "taylormorrison.com.png",
  "tenethealth.com.png",
  "tesla.com.png",
  "textron.com.png",
  "thecampbellscompany.com.png",
  "thecignagroup.com.png",
  "thehartford.com.png",
  "thehersheycompany.com.jpg",
  "thekrogerco.com.jpg",
  "thelevel.ai.png",
  "thewaltdisneycompany.com.png",
  "thinkingmachines.ai.png",
  "thorindustries.com.png",
  "thrivent.com.png",
  "tiaa.org.png",
  "tjx.com.png",
  "tollbrothers.com.png",
  "toolost.com.png",
  "transdigm.com.jpg",
  "travelers.com.png",
  "truckpacker.com.png",
  "twilio.com.png",
  "tysonfoods.com.png",
  "uber.com.png",
  "uhs.com.png",
  "ulta.com.png",
  "unfi.com.png",
  "united.com.jpg",
  "unitedrentals.com.png",
  "unum.com.png",
  "up.com.png",
  "ups.com.png",
  "upstash.com.png",
  "usaa.com.png",
  "usbank.com.png",
  "usfoods.com.png",
  "ussteel.com.png",
  "valero.com.png",
  "vanderbilt.edu.png",
  "vanta.com.png",
  "vates.fr.png",
  "veeam.com.jpg",
  "vercel.com.png",
  "verizon.com.png",
  "vertiv.com.png",
  "vfc.com.png",
  "viatris.com.jpg",
  "visa.com.png",
  "vistaprint.com.png",
  "vistracorp.com.png",
  "vite.dev.jpg",
  "voya.com.jpg",
  "vrtx.com.png",
  "vulcanmaterials.com.png",
  "wabteccorp.com.png",
  "walgreensbootsalliance.com.png",
  "walmart.com.png",
  "wandb.ai.png",
  "watsco.com.jpg",
  "wayfair.com.png",
  "wbd.com.png",
  "webflow.com.png",
  "wecenergygroup.com.png",
  "wellsfargo.com.png",
  "welltower.com.png",
  "wesco.com.png",
  "westerndigital.com.png",
  "westernsouthern.com.png",
  "westlake.com.png",
  "whatnot.com.png",
  "whirlpoolcorp.com.png",
  "williams-sonomainc.com.png",
  "williams.com.jpg",
  "withwatson.co.png",
  "wm.com.png",
  "woodward.com.png",
  "workday.com.png",
  "world-kinect.com.png",
  "writer.com.png",
  "wso2.com.png",
  "x.ai.png",
  "xylem.com.png",
  "yahoo.com.png",
  "yum.com.jpg",
  "yumchina.com.png",
  "zammad.com.png",
  "zapier.com.png",
  "zendesk.com.jpg",
  "zeptonow.com.png",
  "zimmerbiomet.com.png",
  "zoetis.com.png",
  "zoom.us.png",
  "zyxel.com.png",
];
export const FALLBACK_ICONS: ReadonlyMap<string, string> = new Map(
  FALLBACK_FILES.map((file) => [file.slice(0, file.lastIndexOf(".")), "/company-icons/" + file]),
);
