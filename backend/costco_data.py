"""Offline snapshot of Costco 3C + 家電 PDP prices.

Refreshed 2026-12-18 via BFS crawl of Costco PDP "相關推薦" links
(15 家電 + 15 3C items, all real SKUs).
Used by the API (live=False default) and by the offline unit tests so CI stays
offline-safe and free of 429 limits.
"""

import os as _os

# JSON literal = valid Python (strings/numbers/lists). null never appears here
# because defaults fill every field.
DEMO_BASKET = [
  {
    "name": "Soundcore AeroClip 開放式藍牙耳夾耳機",
    "price": 2599.0,
    "currency": "TWD",
    "sku": "161367",
    "url": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Soundcore-AeroClip-Open-Ear-Clip-On-Earbuds/p/161367",
    "tag": "3C",
    "category_path": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Soundcore-AeroClip-Open-Ear-Clip-On-Earbuds/p/161367"
  },
  {
    "name": "iClever BTH18 炫光無線兒童耳機",
    "price": 1079.0,
    "currency": "TWD",
    "sku": "156974",
    "url": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/iClever-BTH18-Kids-Bluetooth-Wireless-Headphones/p/156974",
    "tag": "3C",
    "category_path": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/iClever-BTH18-Kids-Bluetooth-Wireless-Headphones/p/156974"
  },
  {
    "name": "JBL Live 670NC 耳罩式降噪藍牙耳機",
    "price": 2399.0,
    "currency": "TWD",
    "sku": "153876",
    "url": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/JBL-Live-670NC-Over-ear-Noise-Cancelling-Bluetooth-Headphones/p/153876",
    "tag": "3C",
    "category_path": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/JBL-Live-670NC-Over-ear-Noise-Cancelling-Bluetooth-Headphones/p/153876"
  },
  {
    "name": "Hawk 360° 旋轉升降螢幕架 附抽屜",
    "price": 839.0,
    "currency": "TWD",
    "sku": "162427",
    "url": "https://www.costco.com.tw/Digital-Mobile/Office-Equipment-Accessories/Paper-Shredders-Office-Equipment/Hawk-360-Rotating-Height-Adjustable-Monitor-Stand-with-Drawer/p/162427",
    "tag": "3C",
    "category_path": "https://www.costco.com.tw/Digital-Mobile/Office-Equipment-Accessories/Paper-Shredders-Office-Equipment/Hawk-360-Rotating-Height-Adjustable-Monitor-Stand-with-Drawer/p/162427"
  },
  {
    "name": "Apple AirPods 5",
    "price": 4249.0,
    "currency": "TWD",
    "sku": "169089",
    "url": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Apple-AirPods-5/p/169089",
    "tag": "3C",
    "category_path": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Apple-AirPods-5/p/169089"
  },
  {
    "name": "墨覺 專業游泳骨傳導耳機",
    "price": 2999.0,
    "currency": "TWD",
    "sku": "163848",
    "url": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Mojawa-Bone-Conduction-Swimming-Headphones/p/163848",
    "tag": "3C",
    "category_path": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Mojawa-Bone-Conduction-Swimming-Headphones/p/163848"
  },
  {
    "name": "Apple AirPods 5 配備無線充電盒",
    "price": 4899.0,
    "currency": "TWD",
    "sku": "169090",
    "url": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Apple-AirPods-5-with-Wireless-Charging-Case/p/169090",
    "tag": "3C",
    "category_path": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Apple-AirPods-5-with-Wireless-Charging-Case/p/169090"
  },
  {
    "name": "Apple EarPods 具備 Lightning 連接器 (MWTY3FE/A)",
    "price": 539.0,
    "currency": "TWD",
    "sku": "147031",
    "url": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Apple-EarPods-with-Lightning-Connector-MWTY3FEA/p/147031",
    "tag": "3C",
    "category_path": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Apple-EarPods-with-Lightning-Connector-MWTY3FEA/p/147031"
  },
  {
    "name": "Jabra Perform Go 4 藍牙耳機",
    "price": 2799.0,
    "currency": "TWD",
    "sku": "163729",
    "url": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Jabra-Perform-Go-4-Single-Ear-Bluetooth-Headset/p/163729",
    "tag": "3C",
    "category_path": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Jabra-Perform-Go-4-Single-Ear-Bluetooth-Headset/p/163729"
  },
  {
    "name": "PHILIPS 百年紀念半開放頭戴式藍牙耳機-TAH2000",
    "price": 1299.0,
    "currency": "TWD",
    "sku": "159895",
    "url": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Philips-Centennial-Semi-Open-Bluetooth-Headphones-TAH2000/p/159895",
    "tag": "3C",
    "category_path": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Philips-Centennial-Semi-Open-Bluetooth-Headphones-TAH2000/p/159895"
  },
  {
    "name": "Philips Hi-fi 頭戴式藍牙耳機 TAH5209BK",
    "price": 2289.0,
    "currency": "TWD",
    "sku": "153489",
    "url": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Philips-Hi-fi-Over-ear-Wireless-Bluetooth-Headphones-TAH5209BK/p/153489",
    "tag": "3C",
    "category_path": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Philips-Hi-fi-Over-ear-Wireless-Bluetooth-Headphones-TAH5209BK/p/153489"
  },
  {
    "name": "Backbone Dyback Lite 電動升降桌 140公分 X 70公分",
    "price": 7499.0,
    "currency": "TWD",
    "sku": "149173",
    "url": "https://www.costco.com.tw/Furniture-Kitchen/Furniture/Computer-Desk-Chair-Sets/Backbone-Dyback-Lite-Adjustable-Desk-140-cm-X-70-cm/p/149173",
    "tag": "3C",
    "category_path": "https://www.costco.com.tw/Furniture-Kitchen/Furniture/Computer-Desk-Chair-Sets/Backbone-Dyback-Lite-Adjustable-Desk-140-cm-X-70-cm/p/149173"
  },
  {
    "name": "Soodatek 2.1聲道重低音多媒體藍牙喇叭",
    "price": 969.0,
    "currency": "TWD",
    "sku": "153861",
    "url": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Bluetooth-Speakers-Landline-Phones/Soodatek-21-channel-subwoofer-multimedia-Bluetooth-speaker/p/153861",
    "tag": "3C",
    "category_path": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Bluetooth-Speakers-Landline-Phones/Soodatek-21-channel-subwoofer-multimedia-Bluetooth-speaker/p/153861"
  },
  {
    "name": "Jabra Evolve 10 頭戴式 USB 有線耳機麥克風",
    "price": 799.0,
    "currency": "TWD",
    "sku": "156907",
    "url": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Jabra-Evolve-10-Wired-Headset-with-Noise-Cancelling-Microphone/p/156907",
    "tag": "3C",
    "category_path": "https://www.costco.com.tw/Digital-Mobile/Wearables-Audio/Headphones-Audio-Devices/Jabra-Evolve-10-Wired-Headset-with-Noise-Cancelling-Microphone/p/156907"
  },
  {
    "name": "飛利浦 6合1喇叭螢幕支架 SPA6500",
    "price": 3499.0,
    "currency": "TWD",
    "sku": "159205",
    "url": "https://www.costco.com.tw/Digital-Mobile/Laptops-Computers/Keyboards-Mice-Computer-Accessories/Philips-6-in-1-Monitor-Dock-with-Speaker-SPA6500/p/159205",
    "tag": "3C",
    "category_path": "https://www.costco.com.tw/Digital-Mobile/Laptops-Computers/Keyboards-Mice-Computer-Accessories/Philips-6-in-1-Monitor-Dock-with-Speaker-SPA6500/p/159205"
  },
  {
    "name": "BOSE Solo Soundbar 電視音響 II",
    "price": 8149.0,
    "currency": "TWD",
    "sku": "3062725",
    "url": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Soundbars-Home-Theater/BOSE-Solo-Soundbar-TV-Speaker-II/p/3062725",
    "tag": "家電",
    "category_path": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Soundbars-Home-Theater/BOSE-Solo-Soundbar-TV-Speaker-II/p/3062725"
  },
  {
    "name": "Honeywell 淨味空氣清淨機 HPA5350WTWV1",
    "price": 9099.0,
    "currency": "TWD",
    "sku": "157137",
    "url": "https://www.costco.com.tw/Televisions-Appliances/Air-Conditioners-Fans/Coolers-Humidifiers/Honeywell-Air-Purifier-AC1025D/p/157137",
    "tag": "家電",
    "category_path": "https://www.costco.com.tw/Televisions-Appliances/Air-Conditioners-Fans/Coolers-Humidifiers/Honeywell-Air-Purifier-AC1025D/p/157137"
  },
  {
    "name": "JBL BAR 2.1 DEEP BASS (MK2) 2.1聲道條型音箱",
    "price": 9699.0,
    "currency": "TWD",
    "sku": "154155",
    "url": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Soundbars-Home-Theater/JBL-BAR-21-DEEP-BASS-MK2-Channel-Soundbar-With-Wireless-Subwoofer/p/154155",
    "tag": "家電",
    "category_path": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Soundbars-Home-Theater/JBL-BAR-21-DEEP-BASS-MK2-Channel-Soundbar-With-Wireless-Subwoofer/p/154155"
  },
  {
    "name": "Jamo Cinema 3 聲霸+重低音組合",
    "price": 10999.0,
    "currency": "TWD",
    "sku": "163482",
    "url": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Soundbars-Home-Theater/Jamo-Cinema-3-Soundbar-with-Wireless-Subwoofer/p/163482",
    "tag": "家電",
    "category_path": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Soundbars-Home-Theater/Jamo-Cinema-3-Soundbar-with-Wireless-Subwoofer/p/163482"
  },
  {
    "name": "Recolte 食物調理機 RCP-3 (有線版)",
    "price": 1539.0,
    "currency": "TWD",
    "sku": "162967",
    "url": "https://www.costco.com.tw/Televisions-Appliances/Kitchen-Appliances/Coffee-Machines-Blenders-Juicers/Recolte-Food-Chopper-RCP-3/p/162967",
    "tag": "家電",
    "category_path": "https://www.costco.com.tw/Televisions-Appliances/Kitchen-Appliances/Coffee-Machines-Blenders-Juicers/Recolte-Food-Chopper-RCP-3/p/162967"
  },
  {
    "name": "TCL 55吋 P6L 4K Google TV 智慧連網液晶顯示器 不含視訊盒 55P6L",
    "price": 10599.0,
    "currency": "TWD",
    "sku": "161741",
    "url": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Televisions-TV-Accessories/50-59-TVs/TCL-55-inch-P6L-4K-Google-TV-Smart-Monitor-without-Tuner-Box-55P6L/p/161741",
    "tag": "家電",
    "category_path": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Televisions-TV-Accessories/50-59-TVs/TCL-55-inch-P6L-4K-Google-TV-Smart-Monitor-without-Tuner-Box-55P6L/p/161741"
  },
  {
    "name": "飛利浦 2.1 聲道 無線重低音杜比全景聲聲霸 TAB6309",
    "price": 7599.0,
    "currency": "TWD",
    "sku": "147918",
    "url": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Soundbars-Home-Theater/Philips-21-CH-Soundbar-TAB6309/p/147918",
    "tag": "家電",
    "category_path": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Soundbars-Home-Theater/Philips-21-CH-Soundbar-TAB6309/p/147918"
  },
  {
    "name": "Samsung 3.1聲道 兩件式家庭劇院含重低音 HW-S700D/ZW",
    "price": 9999.0,
    "currency": "TWD",
    "sku": "149115",
    "url": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Soundbars-Home-Theater/Samsung-31Ch-Ultra-Slim-Soundbar-HW-S700DZW/p/149115",
    "tag": "家電",
    "category_path": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Soundbars-Home-Theater/Samsung-31Ch-Ultra-Slim-Soundbar-HW-S700DZW/p/149115"
  },
  {
    "name": "JBL Cinema SB580 3.1聲道家庭劇院",
    "price": 10099.0,
    "currency": "TWD",
    "sku": "163730",
    "url": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Soundbars-Home-Theater/JBL-Cinema-SB580-31-Channel-Soundbar-with-Virtual-Dolby-Atmos-and-Wireless-Subwoofer/p/163730",
    "tag": "家電",
    "category_path": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Soundbars-Home-Theater/JBL-Cinema-SB580-31-Channel-Soundbar-with-Virtual-Dolby-Atmos-and-Wireless-Subwoofer/p/163730"
  },
  {
    "name": "Sony 3.1聲道 BRAVIA Theatre Bar 5 單件式喇叭搭配無線重低音揚聲器 HT-B500 |...",
    "price": 11949.0,
    "currency": "TWD",
    "sku": "162420",
    "url": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Soundbars-Home-Theater/Sony-31-Channel-BRAVIA-Theatre-Bar-5-Soundbar-with-Wireless-Subwoofer-HT-B500/p/162420",
    "tag": "家電",
    "category_path": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Soundbars-Home-Theater/Sony-31-Channel-BRAVIA-Theatre-Bar-5-Soundbar-with-Wireless-Subwoofer-HT-B500/p/162420"
  },
  {
    "name": "DeWALT 得偉 乾濕兩用吸塵器",
    "price": 3399.0,
    "currency": "TWD",
    "sku": "6677010",
    "url": "https://www.costco.com.tw/Televisions-Appliances/Small-Appliances/Vacuums-Floor-Care/DeWALT-DryWet-Vacuum/p/6677010",
    "tag": "家電",
    "category_path": "https://www.costco.com.tw/Televisions-Appliances/Small-Appliances/Vacuums-Floor-Care/DeWALT-DryWet-Vacuum/p/6677010"
  },
  {
    "name": "創維 75吋 4K QLED HSR120 AI卡拉OK 聯網液晶顯示器 75Q750GK",
    "price": 25999.0,
    "currency": "TWD",
    "sku": "153992",
    "url": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Televisions-TV-Accessories/70-79-TVs/Skyworth-75-Inch-4K-QLED-HSR120-AI-Karaoke-Smart-Monitor-75Q750GK/p/153992",
    "tag": "家電",
    "category_path": "https://www.costco.com.tw/Televisions-Appliances/TV-Home-Entertainment/Televisions-TV-Accessories/70-79-TVs/Skyworth-75-Inch-4K-QLED-HSR120-AI-Karaoke-Smart-Monitor-75Q750GK/p/153992"
  },
  {
    "name": "Honeywell 濾網 HRF-ARVP300",
    "price": 2699.0,
    "currency": "TWD",
    "sku": "157667",
    "url": "https://www.costco.com.tw/Televisions-Appliances/Cooling-Heating-Air-Treatment/Air-Purifiers-Filters-Accessories/Honeywell-Filter-HRF-ARVP300/p/157667",
    "tag": "家電",
    "category_path": "https://www.costco.com.tw/Televisions-Appliances/Cooling-Heating-Air-Treatment/Air-Purifiers-Filters-Accessories/Honeywell-Filter-HRF-ARVP300/p/157667"
  },
  {
    "name": "Honeywell X560 UVC 殺菌空氣清淨機 HPA560WTW",
    "price": 21599.0,
    "currency": "TWD",
    "sku": "158372",
    "url": "https://www.costco.com.tw/Televisions-Appliances/Cooling-Heating-Air-Treatment/Air-Purifiers-Filters-Accessories/Honeywell-X560-UVC-Air-Purifier-HPA560WTW/p/158372",
    "tag": "家電",
    "category_path": "https://www.costco.com.tw/Televisions-Appliances/Cooling-Heating-Air-Treatment/Air-Purifiers-Filters-Accessories/Honeywell-X560-UVC-Air-Purifier-HPA560WTW/p/158372"
  },
  {
    "name": "伊萊克斯 空氣清淨機 Pure A9 PA91-406GY",
    "price": 9269.0,
    "currency": "TWD",
    "sku": "136398",
    "url": "https://www.costco.com.tw/Televisions-Appliances/Cooling-Heating-Air-Treatment/Air-Purifiers-Filters-Accessories/Electrolux-Tailored-Air-Purifier-Pure-A9-PA91-406GY/p/136398",
    "tag": "家電",
    "category_path": "https://www.costco.com.tw/Televisions-Appliances/Cooling-Heating-Air-Treatment/Air-Purifiers-Filters-Accessories/Electrolux-Tailored-Air-Purifier-Pure-A9-PA91-406GY/p/136398"
  }
]

__all__ = ["DEMO_BASKET"]
