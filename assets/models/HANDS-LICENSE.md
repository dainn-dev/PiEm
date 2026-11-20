# hands.glb — nguồn và giấy phép

`hands.glb` (2 bàn tay, node `HandL` / `HandR`) được dựng từ mô hình **generic-hand** của
[WebXR Input Profiles](https://github.com/immersive-web/webxr-input-profiles)
(gói npm `@webxr-input-profiles/assets@1.0.20`, tệp `dist/profiles/generic-hand/left.glb` và `right.glb`),
phát hành theo giấy phép MIT, © 2019 Amazon.

Đã chỉnh sửa bằng `blender/prepare_hands.py` (chạy headless, xem docstring trong script):
co giãn về cỡ tay người lớn (cổ tay → đầu ngón giữa 18.5 cm), xoay cho lòng bàn tay úp xuống và
ngón chỉ về −Z, dựng lại cây xương (giữ tên joint WebXR), dời joint `*-tip` tới tâm đầu ngón,
bỏ material/UV. `piano.glb` không dùng tài nguyên này.

Tái tạo:

```sh
npm pack @webxr-input-profiles/assets@1.0.20 --ignore-scripts   # trong một thư mục tạm
tar -xzf webxr-input-profiles-assets-1.0.20.tgz
"C:/Program Files/Blender Foundation/Blender 5.3/blender.exe" --background --factory-startup \
  --python blender/prepare_hands.py -- <thư-mục-tạm>/package/dist/profiles/generic-hand
```

## MIT License (nguyên văn từ gói gốc)

```
MIT License

Copyright (c) 2019 Amazon

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is furnished
to do so, subject to the following conditions:

The above copyright notice and this permission notice (including the next
paragraph) shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS
OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF
OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```
