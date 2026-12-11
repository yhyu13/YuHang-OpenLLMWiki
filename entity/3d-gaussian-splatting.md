---
type: entity
category: architecture
aliases:
  - 3DGS
  - 3D 高斯泼溅
  - Gaussian Splatting
status: solid
created: 2026-12-11
updated: 2026-12-11
---

# 3D 高斯泼溅 (3D Gaussian Splatting)

### 定义 (Definition)
一种由空间中心位置、各向异性三维协方差矩阵、不透明度及球谐函数系数共同定义的显式可微分基元集合，通过 GPU 瓦片排序与光栅化（Tile-based Rasterization）实现实时高质量新视角合成。

### 核心机制与特征 (Mechanisms & Properties)
- **瓦片级极速光栅化**：将传统 NeRF 的重算开销转化为 GPU 高并行度的几何投射与深度排序。
- **显存带宽吞吐敏感**：数百万无序高斯图元导致严重的显存带宽开销与过绘制（Overdraw）。

### 边界与典型误区 (Boundaries & Common Fallacies)
- **典型混淆**：不要与经典粒子系统混淆；3D 高斯具备各向异性协方差变换并支持端到端梯度反传自适应稠密化（Adaptive Density Control）。

### 关联实体 (Related Entities)
- 前置起源: [[entity/implicit-neural-field]]
- 硬件合流: [[entity/hardware-rt-native-primitive]]
- 物理结合: [[entity/topology-dynamic-splatting]]
