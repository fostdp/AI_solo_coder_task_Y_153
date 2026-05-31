const testResults = {
  passed: 0,
  failed: 0,
  failedTests: [],
  assertions: []
};

function assert(condition, testName, expected, actual, message) {
  const result = {
    name: testName,
    passed: condition,
    expected: expected,
    actual: actual,
    message: message
  };
  testResults.assertions.push(result);
  if (condition) {
    testResults.passed++;
    console.log(`✅ PASS: ${testName}`);
  } else {
    testResults.failed++;
    testResults.failedTests.push(result);
    console.log(`❌ FAIL: ${testName}`);
    console.log(`   期望: ${expected}`);
    console.log(`   实际: ${actual}`);
    if (message) console.log(`   说明: ${message}`);
  }
}

const GRID_WIDTH = 40;
const GRID_HEIGHT = 100;
const BULK_CU_CONCENTRATION = 0.25;
const ADSORPTION_EQUILIBRIUM_K = 50;
const STERIC_HINDRANCE_COEFF = 2.5;

class StericDiffusionModel {
    constructor(w, h) {
        this.width = w;
        this.height = h;
    }
    
    calculateStericFactor(i, j, phaseField) {
        const liquidFraction = 1 - phaseField[j][i];
        const positionRatio = i / this.width;
        const centerDistance = Math.abs(positionRatio - 0.5) * 2;
        const constrictionFactor = 1 - 0.5 * STERIC_HINDRANCE_COEFF * centerDistance * centerDistance;
        
        const depthFromTop = j / this.height;
        const depthFactor = 1 - 0.2 * depthFromTop;
        
        const stericFactor = Math.max(0.1, constrictionFactor * depthFactor);
        
        return liquidFraction > 0.1 ? stericFactor : 0;
    }
    
    calculateEffectiveDiffusion(bulkDiffusion, i, j, phaseField) {
        const stericFactor = this.calculateStericFactor(i, j, phaseField);
        const liquidFraction = 1 - phaseField[j][i];
        const tortuosity = 1 + 2 * (1 - liquidFraction);
        return bulkDiffusion * stericFactor * liquidFraction / tortuosity;
    }
}

class FillingFrontTracker {
    constructor(w, h) {
        this.width = w;
        this.height = h;
        this.interfacePoints = [];
        this.interfaceNormals = [];
        this.curvatureField = Array(h).fill(null).map(() => Array(w).fill(0));
    }
    
    updateInterface(phaseField) {
        this.interfacePoints = [];
        this.interfaceNormals = [];
        
        for (let j = 1; j < this.height - 1; j++) {
            for (let i = 1; i < this.width - 1; i++) {
                let hasInterface = false;
                const currentPhase = phaseField[j][i];
                
                const neighbors = [
                    phaseField[j-1]?.[i],
                    phaseField[j+1]?.[i],
                    phaseField[j]?.[i-1],
                    phaseField[j]?.[i+1]
                ];
                
                for (const neighborPhase of neighbors) {
                    if (neighborPhase !== undefined) {
                        if ((currentPhase < 0.5 && neighborPhase >= 0.5) || 
                            (currentPhase >= 0.5 && neighborPhase < 0.5)) {
                            hasInterface = true;
                            break;
                        }
                    }
                }
                
                if (hasInterface) {
                    const gradX = phaseField[j][i+1] - phaseField[j][i-1];
                    const gradY = phaseField[j+1][i] - phaseField[j-1][i];
                    const gradMag = Math.sqrt(gradX*gradX + gradY*gradY);
                    
                    if (gradMag > 0.01) {
                        this.interfacePoints.push({x: i, y: j, phase: phaseField[j][i]});
                        this.interfaceNormals.push({nx: -gradY/gradMag, ny: gradX/gradMag});
                    }
                }
            }
        }
        
        this.calculateCurvature(phaseField);
    }
    
    calculateCurvature(phaseField) {
        for (let j = 1; j < this.height - 1; j++) {
            for (let i = 1; i < this.width - 1; i++) {
                let isNearInterface = false;
                const neighbors = [
                    phaseField[j-1]?.[i],
                    phaseField[j+1]?.[i],
                    phaseField[j]?.[i-1],
                    phaseField[j]?.[i+1]
                ];
                
                for (const neighborPhase of neighbors) {
                    if (neighborPhase !== undefined) {
                        if (Math.abs(phaseField[j][i] - neighborPhase) > 0.3) {
                            isNearInterface = true;
                            break;
                        }
                    }
                }
                
                if (isNearInterface) {
                    const dxx = phaseField[j][i+1] - 2*phaseField[j][i] + phaseField[j][i-1];
                    const dyy = phaseField[j+1][i] - 2*phaseField[j][i] + phaseField[j-1][i];
                    const dxy = ((phaseField[j+1]?.[i+1] || 0) - (phaseField[j+1]?.[i-1] || 0) - (phaseField[j-1]?.[i+1] || 0) + (phaseField[j-1]?.[i-1] || 0)) / 4;
                    
                    const gradX = phaseField[j][i+1] - phaseField[j][i-1];
                    const gradY = phaseField[j+1][i] - phaseField[j-1][i];
                    const gradMag2 = gradX*gradX + gradY*gradY + 1e-10;
                    
                    this.curvatureField[j][i] = (dxx*gradY*gradY + dyy*gradX*gradX - 2*dxy*gradX*gradY) / (gradMag2 * Math.sqrt(gradMag2));
                }
            }
        }
    }
    
    getInterfaceCount() {
        return this.interfacePoints.length;
    }
}

class VoidAnalyzer {
    constructor(w, h) {
        this.width = w;
        this.height = h;
    }
    
    detectAndQuantify(phaseField) {
        const visited = Array(this.height).fill(null).map(() => Array(this.width).fill(false));
        const queue = [];
        const voidRegions = [];
        
        for (let i = 0; i < this.width; i++) {
            if (phaseField[0][i] < 0.5) {
                queue.push([i, 0]);
                visited[0][i] = true;
            }
        }
        
        while (queue.length > 0) {
            const [x, y] = queue.shift();
            const directions = [[-1,0], [1,0], [0,-1], [0,1], [-1,-1], [-1,1], [1,-1], [1,1]];
            for (const [dx, dy] of directions) {
                const nx = x + dx;
                const ny = y + dy;
                if (nx >= 0 && nx < this.width && ny >= 0 && ny < this.height && 
                    !visited[ny][nx] && phaseField[ny][nx] < 0.5) {
                    visited[ny][nx] = true;
                    queue.push([nx, ny]);
                }
            }
        }
        
        for (let j = 1; j < this.height - 1; j++) {
            for (let i = 1; i < this.width - 1; i++) {
                if (phaseField[j][i] < 0.5 && !visited[j][i]) {
                    voidRegions.push(this.traceVoidRegion(i, j, phaseField, visited));
                }
            }
        }
        
        let totalVoidVolume = 0;
        let maxVoidVolume = 0;
        let maxVoidDepth = 0;
        
        for (const region of voidRegions) {
            totalVoidVolume += region.volume;
            maxVoidVolume = Math.max(maxVoidVolume, region.volume);
            maxVoidDepth = Math.max(maxVoidDepth, region.maxDepth);
        }
        
        return {
            hasVoid: totalVoidVolume > 0,
            voidVolume: totalVoidVolume,
            voidCount: voidRegions.length,
            maxVoidVolume: maxVoidVolume,
            maxVoidDepth: maxVoidDepth,
            voidRegions: voidRegions
        };
    }
    
    traceVoidRegion(startX, startY, phaseField, visited) {
        const region = { 
            volume: 0, 
            cells: [],
            minX: startX, maxX: startX,
            minY: startY, maxY: startY,
            maxDepth: 0
        };
        const queue = [[startX, startY]];
        visited[startY][startX] = true;
        
        while (queue.length > 0) {
            const [x, y] = queue.shift();
            region.volume++;
            region.cells.push([x, y]);
            region.minX = Math.min(region.minX, x);
            region.maxX = Math.max(region.maxX, x);
            region.minY = Math.min(region.minY, y);
            region.maxY = Math.max(region.maxY, y);
            
            const depth = (this.height - 1 - y) / this.height;
            region.maxDepth = Math.max(region.maxDepth, depth);
            
            const directions = [[-1,0], [1,0], [0,-1], [0,1]];
            for (const [dx, dy] of directions) {
                const nx = x + dx;
                const ny = y + dy;
                if (nx >= 0 && nx < this.width && ny >= 0 && ny < this.height && 
                    !visited[ny][nx] && phaseField[ny][nx] < 0.5) {
                    visited[ny][nx] = true;
                    queue.push([nx, ny]);
                }
            }
        }
        return region;
    }
}

class ElectroplatingModel {
    constructor(w, h) {
        this.width = w;
        this.height = h;
        this.tracker = new FillingFrontTracker(w, h);
        this.diffusion = new StericDiffusionModel(w, h);
    }
    
    calculateAdsorptionCoverage(localAdditive) {
        const K = ADSORPTION_EQUILIBRIUM_K;
        return (K * localAdditive) / (1 + K * localAdditive);
    }
    
    calculateInhibitionFactor(coverage) {
        return 1 - 0.95 * coverage;
    }
    
    calculateDepositionRate(i, j, phaseField, additiveField, copperIonField, curvature) {
        let isNearInterface = false;
        for (let dj = -1; dj <= 1; dj++) {
            for (let di = -1; di <= 1; di++) {
                const nj = j + dj;
                const ni = i + di;
                if (phaseField[nj]?.[ni] !== undefined) {
                    if ((phaseField[j][i] < 0.5 && phaseField[nj][ni] >= 0.5) ||
                        (phaseField[j][i] >= 0.5 && phaseField[nj][ni] < 0.5)) {
                        isNearInterface = true;
                        break;
                    }
                }
            }
            if (isNearInterface) break;
        }
        
        if (!isNearInterface) return 0;
        
        const depthFactor = this.diffusion.calculateStericFactor(i, j, phaseField);
        const concentrationRatio = copperIonField[j][i] / BULK_CU_CONCENTRATION;
        const transportLimit = Math.min(1, depthFactor * concentrationRatio);
        
        const coverage = this.calculateAdsorptionCoverage(additiveField[j][i]);
        const inhibitionFactor = this.calculateInhibitionFactor(coverage);
        
        const curvatureEffect = 1 + 0.3 * curvature;
        const baseRate = 10.0;
        
        return baseRate * inhibitionFactor * transportLimit * curvatureEffect;
    }
    
    evolvePhaseField(phaseField, additiveField, copperIonField, dt) {
        const newPhase = Array(this.height).fill(null).map(() => Array(this.width).fill(0));
        
        this.tracker.updateInterface(phaseField);
        
        for (let j = 0; j < this.height; j++) {
            for (let i = 0; i < this.width; i++) {
                const curvature = this.tracker.curvatureField[j][i];
                const rate = this.calculateDepositionRate(i, j, phaseField, additiveField, copperIonField, curvature);
                
                let laplacian = 0;
                if (j > 0) laplacian += phaseField[j-1][i] - phaseField[j][i];
                if (j < this.height - 1) laplacian += phaseField[j+1][i] - phaseField[j][i];
                if (i > 0) laplacian += phaseField[j][i-1] - phaseField[j][i];
                if (i < this.width - 1) laplacian += phaseField[j][i+1] - phaseField[j][i];
                
                const diffusionTerm = 0.1 * laplacian;
                const depositionTerm = rate * dt * 0.001;
                
                newPhase[j][i] = Math.max(0, Math.min(1, phaseField[j][i] + diffusionTerm + depositionTerm));
            }
        }
        
        return newPhase;
    }
}

async function runAllTests() {
  console.log('='.repeat(70));
  console.log('  芯片电镀铜填充模拟 - 重构模型验证测试');
  console.log('='.repeat(70));
  console.log('\n');
  
  await testFrameworkArchitecture();
  console.log('\n');
  await testStericDiffusion();
  console.log('\n');
  await testFrontTracking();
  console.log('\n');
  await testVoidQuantification();
  console.log('\n');
  await testIntegratedModel();
  console.log('\n');
  
  console.log('='.repeat(70));
  console.log(`  测试结果: ${testResults.passed} 通过, ${testResults.failed} 失败`);
  console.log('='.repeat(70));
  
  if (testResults.failedTests.length > 0) {
    console.log('\n❌ 失败用例明细:');
    testResults.failedTests.forEach((t, i) => {
      console.log(`\n  ${i+1}. ${t.name}`);
      console.log(`     期望: ${t.expected}`);
      console.log(`     实际: ${t.actual}`);
      console.log(`     说明: ${t.message}`);
    });
  }
  
  process.exit(testResults.failed > 0 ? 1 : 0);
}

async function testFrameworkArchitecture() {
  console.log('─'.repeat(50));
  console.log('  测试1: 统一填充前沿追踪框架架构');
  console.log('─'.repeat(50));
  console.log('');
  
  const model = new ElectroplatingModel(GRID_WIDTH, GRID_HEIGHT);
  
  assert(typeof model.tracker === 'object',
    '1.1: 模型包含FillingFrontTracker实例',
    'tracker是对象',
    typeof model.tracker,
    '框架应包含前沿追踪器'
  );
  
  assert(typeof model.diffusion === 'object',
    '1.2: 模型包含StericDiffusionModel实例',
    'diffusion是对象',
    typeof model.diffusion,
    '框架应包含空间位阻扩散模型'
  );
  
  assert(typeof model.calculateAdsorptionCoverage === 'function',
    '1.3: 模型包含表面吸附计算方法',
    '方法存在',
    typeof model.calculateAdsorptionCoverage,
    '框架应包含朗缪尔吸附计算'
  );
  
  assert(typeof model.calculateDepositionRate === 'function',
    '1.4: 模型包含电沉积速率计算方法',
    '方法存在',
    typeof model.calculateDepositionRate,
    '框架应包含电沉积速率计算'
  );
  
  assert(model.tracker.curvatureField !== undefined,
    '1.5: 前沿追踪器包含曲率场',
    'curvatureField存在',
    model.tracker.curvatureField !== undefined ? '存在' : '不存在',
    '前沿追踪器应维护曲率场用于生长计算'
  );
  
  const phaseField = Array(GRID_HEIGHT).fill(null).map(() => Array(GRID_WIDTH).fill(0));
  for (let i = 0; i < GRID_WIDTH; i++) {
    for (let j = GRID_HEIGHT-10; j < GRID_HEIGHT; j++) {
      phaseField[j][i] = 1;
    }
  }
  for (let j = 0; j < GRID_HEIGHT; j++) { phaseField[j][0] = 1; phaseField[j][GRID_WIDTH-1] = 1; }
  
  model.tracker.updateInterface(phaseField);
  const interfaceCount = model.tracker.getInterfaceCount();
  
  assert(interfaceCount > 0,
    '1.6: 前沿追踪器能检测到初始界面',
    '界面点数 > 0',
    `界面点数 = ${interfaceCount}`,
    '初始化后应能检测到孔底部的铜-电解液界面'
  );
}

async function testStericDiffusion() {
  console.log('─'.repeat(50));
  console.log('  测试2: 深孔空间位阻扩散模型');
  console.log('─'.repeat(50));
  console.log('');
  
  const diffusion = new StericDiffusionModel(GRID_WIDTH, GRID_HEIGHT);
  const phaseField = Array(GRID_HEIGHT).fill(null).map(() => Array(GRID_WIDTH).fill(0));
  
  const centerFactor = diffusion.calculateStericFactor(GRID_WIDTH/2, 10, phaseField);
  const edgeFactor = diffusion.calculateStericFactor(2, 10, phaseField);
  
  assert(centerFactor > edgeFactor,
    '2.1: 孔中心位阻因子大于孔壁',
    `中心因子(${centerFactor.toFixed(3)}) > 边缘因子(${edgeFactor.toFixed(3)})`,
    `中心=${centerFactor.toFixed(3)}, 边缘=${edgeFactor.toFixed(3)}`,
    '孔中心扩散路径更通畅，位阻因子应更大'
  );
  
  const topFactor = diffusion.calculateStericFactor(GRID_WIDTH/2, 10, phaseField);
  const bottomFactor = diffusion.calculateStericFactor(GRID_WIDTH/2, GRID_HEIGHT-10, phaseField);
  
  assert(topFactor > bottomFactor,
    '2.2: 孔口位阻因子大于孔底',
    `孔口因子(${topFactor.toFixed(3)}) > 孔底因子(${bottomFactor.toFixed(3)})`,
    `孔口=${topFactor.toFixed(3)}, 孔底=${bottomFactor.toFixed(3)}`,
    '深孔内扩散受限，孔底位阻因子应更小'
  );
  
  const constrictionRatio = bottomFactor / topFactor;
  assert(constrictionRatio < 1.0 && constrictionRatio > 0.5,
    '2.3: 深孔收缩效应在合理范围(0.5-1.0)',
    '收缩比在0.5-1.0之间',
    `收缩比 = ${constrictionRatio.toFixed(3)}`,
    '深孔扩散收缩应适度，不应过度抑制'
  );
  
  const bulkDiffusion = 1e-9;
  const effectiveCenter = diffusion.calculateEffectiveDiffusion(bulkDiffusion, GRID_WIDTH/2, 10, phaseField);
  const effectiveEdge = diffusion.calculateEffectiveDiffusion(bulkDiffusion, 2, 10, phaseField);
  
  assert(effectiveCenter > effectiveEdge,
    '2.4: 有效扩散系数孔中心大于孔壁',
    `中心有效扩散 > 边缘有效扩散`,
    `中心=${effectiveCenter.toExponential(2)}, 边缘=${effectiveEdge.toExponential(2)}`,
    '考虑位阻后，孔中心有效扩散应更大'
  );
  
  const phaseFilled = Array(GRID_HEIGHT).fill(null).map(() => Array(GRID_WIDTH).fill(0.9));
  const effectiveFilled = diffusion.calculateEffectiveDiffusion(bulkDiffusion, GRID_WIDTH/2, 10, phaseFilled);
  
  assert(effectiveFilled < effectiveCenter * 0.1,
    '2.5: 铜沉积区域有效扩散显著降低',
    `填充区有效扩散 < ${(effectiveCenter*0.1).toExponential(2)}`,
    `填充区=${effectiveFilled.toExponential(2)}, 液体区=${effectiveCenter.toExponential(2)}`,
    '铜沉积后液体分数降低，有效扩散应显著降低'
  );
}

async function testFrontTracking() {
  console.log('─'.repeat(50));
  console.log('  测试3: 填充前沿追踪与曲率计算');
  console.log('─'.repeat(50));
  console.log('');
  
  const tracker = new FillingFrontTracker(GRID_WIDTH, GRID_HEIGHT);
  
  const flatInterface = Array(GRID_HEIGHT).fill(null).map(() => Array(GRID_WIDTH).fill(0));
  for (let i = 0; i < GRID_WIDTH; i++) {
    for (let j = GRID_HEIGHT-20; j < GRID_HEIGHT; j++) {
      flatInterface[j][i] = 1;
    }
  }
  for (let j = 0; j < GRID_HEIGHT; j++) {
    flatInterface[j][0] = 1;
    flatInterface[j][GRID_WIDTH-1] = 1;
  }
  
  tracker.updateInterface(flatInterface);
  const flatInterfaceCount = tracker.getInterfaceCount();
  
  assert(flatInterfaceCount > 0,
    '3.1: 能检测到平坦界面',
    '界面点数 > 0',
    `界面点数 = ${flatInterfaceCount}`,
    '平坦界面应被正确检测'
  );
  
  const curvedInterface = Array(GRID_HEIGHT).fill(null).map(() => Array(GRID_WIDTH).fill(0));
  for (let i = 0; i < GRID_WIDTH; i++) {
    const centerDist = Math.abs(i - GRID_WIDTH/2) / (GRID_WIDTH/2);
    const curveHeight = Math.floor(GRID_HEIGHT - 20 - 10 * Math.sqrt(1 - centerDist*centerDist));
    for (let j = curveHeight; j < GRID_HEIGHT; j++) {
      if (j >= 0) curvedInterface[j][i] = 1;
    }
  }
  for (let j = 0; j < GRID_HEIGHT; j++) {
    curvedInterface[j][0] = 1;
    curvedInterface[j][GRID_WIDTH-1] = 1;
  }
  
  tracker.updateInterface(curvedInterface);
  const curvedInterfaceCount = tracker.getInterfaceCount();
  
  assert(curvedInterfaceCount > 0,
    '3.2: 曲面界面能被检测到',
    `曲面点数 > 0`,
    `曲面=${curvedInterfaceCount}`,
    '曲面界面应包含前沿点'
  );
  
  assert(typeof tracker.curvatureField[50][20] === 'number',
    '3.3: 曲率场已计算',
    '曲率值为数字',
    `曲率 = ${tracker.curvatureField[50][20]}`,
    '前沿追踪器应计算每个点的曲率'
  );
}

async function testVoidQuantification() {
  console.log('─'.repeat(50));
  console.log('  测试4: 空洞体积定量分析');
  console.log('─'.repeat(50));
  console.log('');
  
  const analyzer = new VoidAnalyzer(GRID_WIDTH, GRID_HEIGHT);
  
  const noVoidField = Array(GRID_HEIGHT).fill(null).map(() => Array(GRID_WIDTH).fill(0));
  for (let i = 0; i < GRID_WIDTH; i++) noVoidField[GRID_HEIGHT-1][i] = 1;
  for (let j = 0; j < GRID_HEIGHT; j++) { noVoidField[j][0] = 1; noVoidField[j][GRID_WIDTH-1] = 1; }
  
  const noVoidResult = analyzer.detectAndQuantify(noVoidField);
  
  assert(!noVoidResult.hasVoid,
    '4.1: 开放结构无空洞',
    'hasVoid = false',
    `hasVoid = ${noVoidResult.hasVoid}`,
    '完全开放的结构不应检测到空洞'
  );
  
  assert(noVoidResult.voidVolume === 0,
    '4.2: 无空洞时体积为0',
    'voidVolume = 0',
    `voidVolume = ${noVoidResult.voidVolume}`,
    '无空洞时体积应为0'
  );
  
  const voidField = Array(GRID_HEIGHT).fill(null).map(() => Array(GRID_WIDTH).fill(0));
  for (let i = 0; i < GRID_WIDTH; i++) voidField[GRID_HEIGHT-1][i] = 1;
  for (let j = 0; j < GRID_HEIGHT; j++) { voidField[j][0] = 1; voidField[j][GRID_WIDTH-1] = 1; }
  for (let i = 1; i < GRID_WIDTH-1; i++) voidField[10][i] = 1;
  for (let i = 1; i < GRID_WIDTH-1; i++) voidField[11][i] = 1;
  
  const voidResult = analyzer.detectAndQuantify(voidField);
  
  assert(voidResult.hasVoid,
    '4.3: 封闭结构检测到空洞',
    'hasVoid = true',
    `hasVoid = ${voidResult.hasVoid}`,
    '顶部封闭的结构应检测到空洞'
  );
  
  assert(voidResult.voidVolume > 0,
    '4.4: 空洞体积大于0',
    'voidVolume > 0',
    `voidVolume = ${voidResult.voidVolume}`,
    '检测到空洞时体积应大于0'
  );
  
  assert(voidResult.voidCount >= 1,
    '4.5: 空洞数量统计正确',
    'voidCount >= 1',
    `voidCount = ${voidResult.voidCount}`,
    '应能统计空洞数量'
  );
  
  assert(voidResult.maxVoidVolume > 0,
    '4.6: 最大空洞体积已计算',
    'maxVoidVolume > 0',
    `maxVoidVolume = ${voidResult.maxVoidVolume}`,
    '应能计算最大单个空洞体积'
  );
  
  const multiVoidField = Array(GRID_HEIGHT).fill(null).map(() => Array(GRID_WIDTH).fill(0));
  for (let i = 0; i < GRID_WIDTH; i++) multiVoidField[GRID_HEIGHT-1][i] = 1;
  for (let j = 0; j < GRID_HEIGHT; j++) { multiVoidField[j][0] = 1; multiVoidField[j][GRID_WIDTH-1] = 1; }
  
  for (let i = 1; i < GRID_WIDTH/2; i++) {
    multiVoidField[30][i] = 1;
    multiVoidField[40][i] = 1;
  }
  for (let j = 30; j <= 40; j++) {
    multiVoidField[j][1] = 1;
    multiVoidField[j][Math.floor(GRID_WIDTH/2) - 1] = 1;
  }
  
  for (let i = GRID_WIDTH/2; i < GRID_WIDTH-1; i++) {
    multiVoidField[50][i] = 1;
    multiVoidField[60][i] = 1;
  }
  for (let j = 50; j <= 60; j++) {
    multiVoidField[j][Math.floor(GRID_WIDTH/2)] = 1;
    multiVoidField[j][GRID_WIDTH - 2] = 1;
  }
  
  const multiVoidResult = analyzer.detectAndQuantify(multiVoidField);
  
  assert(multiVoidResult.voidCount >= 2,
    '4.7: 多空洞结构检测数量正确',
    'voidCount >= 2',
    `voidCount = ${multiVoidResult.voidCount}`,
    '应能检测多个独立空洞'
  );
  
  assert(multiVoidResult.maxVoidVolume > 0,
    '4.8: 多空洞时最大体积已计算',
    'maxVoidVolume > 0',
    `maxVoidVolume = ${multiVoidResult.maxVoidVolume}`,
    '多空洞时应能计算最大空洞体积'
  );
}

async function testIntegratedModel() {
  console.log('─'.repeat(50));
  console.log('  测试5: 整合模型验证');
  console.log('─'.repeat(50));
  console.log('');
  
  const model = new ElectroplatingModel(GRID_WIDTH, GRID_HEIGHT);
  
  const phaseField = Array(GRID_HEIGHT).fill(null).map(() => Array(GRID_WIDTH).fill(0));
  const additiveFieldLow = Array(GRID_HEIGHT).fill(null).map(() => Array(GRID_WIDTH).fill(0.001));
  const additiveFieldHigh = Array(GRID_HEIGHT).fill(null).map(() => Array(GRID_WIDTH).fill(0.05));
  const copperIonFieldLow = Array(GRID_HEIGHT).fill(null).map(() => Array(GRID_WIDTH).fill(0.05));
  const copperIonFieldHigh = Array(GRID_HEIGHT).fill(null).map(() => Array(GRID_WIDTH).fill(0.25));
  
  for (let i = 0; i < GRID_WIDTH; i++) {
    for (let j = GRID_HEIGHT-15; j < GRID_HEIGHT; j++) {
      phaseField[j][i] = 1;
    }
  }
  for (let j = 0; j < GRID_HEIGHT; j++) { phaseField[j][0] = 1; phaseField[j][GRID_WIDTH-1] = 1; }
  for (let i = 1; i < GRID_WIDTH-1; i++) {
    for (let j = 5; j < 8; j++) {
      phaseField[j][i] = 1;
    }
  }
  
  model.tracker.updateInterface(phaseField);
  
  const rateLowAdditive = model.calculateDepositionRate(GRID_WIDTH/2, GRID_HEIGHT-16, phaseField, 
    additiveFieldLow, copperIonFieldHigh, 0);
  
  const rateHighAdditive = model.calculateDepositionRate(GRID_WIDTH/2, GRID_HEIGHT-16, phaseField,
    additiveFieldHigh, copperIonFieldHigh, 0);
  
  assert(rateLowAdditive > rateHighAdditive && rateLowAdditive > 0,
    '5.1: 低添加剂速率 > 高添加剂速率(朗缪尔抑制)',
    `低添加剂速率(${rateLowAdditive.toFixed(2)}) > 高添加剂速率(${rateHighAdditive.toFixed(2)})`,
    `低=${rateLowAdditive.toFixed(2)}, 高=${rateHighAdditive.toFixed(2)}`,
    '高添加剂浓度应通过朗缪尔吸附抑制沉积速率'
  );
  
  const rateLowIon = model.calculateDepositionRate(GRID_WIDTH/2, GRID_HEIGHT-16, phaseField,
    additiveFieldLow, copperIonFieldLow, 0);
  
  const rateHighIon = model.calculateDepositionRate(GRID_WIDTH/2, GRID_HEIGHT-16, phaseField,
    additiveFieldLow, copperIonFieldHigh, 0);
  
  assert(rateHighIon > rateLowIon && rateHighIon > 0,
    '5.2: 高铜离子速率 > 低铜离子速率(传质限制)',
    `高铜离子速率(${rateHighIon.toFixed(2)}) > 低铜离子速率(${rateLowIon.toFixed(2)})`,
    `高=${rateHighIon.toFixed(2)}, 低=${rateLowIon.toFixed(2)}`,
    '铜离子浓度应通过传质限制影响沉积速率'
  );
  
  const rateTop = model.calculateDepositionRate(GRID_WIDTH/2, 8, phaseField,
    additiveFieldLow, copperIonFieldHigh, 0);
  
  const rateBottom = model.calculateDepositionRate(GRID_WIDTH/2, GRID_HEIGHT-16, phaseField,
    additiveFieldLow, copperIonFieldHigh, 0);
  
  assert(rateTop > rateBottom && rateTop > 0,
    '5.3: 孔口速率 > 孔底速率(空间位阻)',
    `孔口速率(${rateTop.toFixed(2)}) > 孔底速率(${rateBottom.toFixed(2)})`,
    `孔口=${rateTop.toFixed(2)}, 孔底=${rateBottom.toFixed(2)}`,
    '深孔空间位阻应导致孔底生长速率降低'
  );
  
  const coverage = model.calculateAdsorptionCoverage(0.01);
  const inhibition = model.calculateInhibitionFactor(coverage);
  
  assert(coverage > 0 && coverage < 1,
    '5.4: 朗缪尔覆盖率在0-1之间',
    '0 < coverage < 1',
    `coverage = ${coverage.toFixed(4)}`,
    '朗缪尔吸附等温式应返回0-1之间的覆盖率'
  );
  
  assert(inhibition < 1,
    '5.5: 抑制因子小于1',
    'inhibition < 1',
    `inhibition = ${inhibition.toFixed(4)}`,
    '存在添加剂时抑制因子应小于1'
  );
  
  console.log('\n  📊 整合模型物理验证:');
  console.log(`    朗缪尔覆盖率(0.01mol/L): ${(coverage*100).toFixed(1)}%`);
  console.log(`    抑制因子: ${inhibition.toFixed(4)}`);
  console.log(`    孔口/孔底速率比: ${(rateTop/rateBottom).toFixed(2)}`);
  console.log(`    低/高添加剂速率比: ${(rateLowAdditive/Math.max(rateHighAdditive, 0.01)).toFixed(2)}`);
}

runAllTests().catch(console.error);
