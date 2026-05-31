const express = require('express');
const request = require('http');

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

function simulateGrowthRate(additiveConc, currentDensity, depth) {
  const FARADAY = 96485;
  const MOLAR_MASS_CU = 0.06355;
  const DENSITY_CU = 8960;
  const BULK_CU_CONCENTRATION = 0.25;
  const ADSORPTION_EQUILIBRIUM_K = 50;
  
  const baseRate = (currentDensity * 0.001 * MOLAR_MASS_CU) / (2 * FARADAY * DENSITY_CU) * 1e9;
  
  const coverage = (ADSORPTION_EQUILIBRIUM_K * additiveConc) / (1 + ADSORPTION_EQUILIBRIUM_K * additiveConc);
  const inhibitionFactor = 1 - 0.95 * coverage;
  
  const localCuIon = BULK_CU_CONCENTRATION * (1 - 0.3 * depth);
  const concentrationRatio = localCuIon / BULK_CU_CONCENTRATION;
  const depthFactor = 1 - 0.2 * depth;
  const transportFactor = Math.min(concentrationRatio, depthFactor * concentrationRatio);
  
  return baseRate * inhibitionFactor * transportFactor;
}

function detectVoidFromGrid(copperGrid, gridWidth, gridHeight) {
  const visited = Array(gridHeight).fill(null).map(() => Array(gridWidth).fill(false));
  const queue = [];
  
  for (let i = 0; i < gridWidth; i++) {
    if (copperGrid[0][i] < 0.8) {
      queue.push([i, 0]);
      visited[0][i] = true;
    }
  }
  
  while (queue.length > 0) {
    const [x, y] = queue.shift();
    const directions = [[-1,0], [1,0], [0,-1], [0,1]];
    
    for (const [dx, dy] of directions) {
      const nx = x + dx;
      const ny = y + dy;
      
      if (nx >= 0 && nx < gridWidth && ny >= 0 && ny < gridHeight && 
          !visited[ny][nx] && copperGrid[ny][nx] < 0.8) {
        visited[ny][nx] = true;
        queue.push([nx, ny]);
      }
    }
  }
  
  let voidVolume = 0;
  for (let j = 0; j < gridHeight; j++) {
    for (let i = 0; i < gridWidth; i++) {
      if (i > 0 && i < gridWidth - 1 && j < gridHeight - 1) {
        if (copperGrid[j][i] < 0.8 && !visited[j][i]) {
          voidVolume++;
        }
      }
    }
  }
  
  return voidVolume;
}

async function runAllTests() {
  console.log('='.repeat(70));
  console.log('  芯片电镀铜填充模拟 - Bug修复验证测试');
  console.log('='.repeat(70));
  console.log('\n');
  
  await testBug1_InhibitorEffect();
  console.log('\n');
  await testBug2_HighCurrentVoid();
  console.log('\n');
  await testBug3_QuantitativeSnapshot();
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

async function testBug1_InhibitorEffect() {
  console.log('─'.repeat(50));
  console.log('  测试1: 抑制剂浓度对填充速率的影响');
  console.log('─'.repeat(50));
  console.log('  模型: 朗缪尔吸附等温式 θ = KC/(1+KC)');
  console.log('  验证: 抑制剂浓度增加时，填充速率应下降');
  console.log('');
  
  const currentDensity = 20;
  const rates = [];
  const concentrations = [0, 0.001, 0.005, 0.01, 0.02, 0.05];
  
  console.log('  浓度(mol/L)  |  覆盖率(%)  |  抑制因子  |  生长速率(nm/s)');
  console.log('  ' + '-'.repeat(70));
  
  concentrations.forEach(conc => {
    const K = 50;
    const coverage = (K * conc) / (1 + K * conc);
    const inhibitionFactor = 1 - 0.95 * coverage;
    const rate = simulateGrowthRate(conc, currentDensity, 0);
    rates.push(rate);
    
    console.log(`  ${conc.toFixed(3).padEnd(12)} | ${(coverage*100).toFixed(1).padStart(8)}% | ${inhibitionFactor.toFixed(4).padStart(8)} | ${rate.toFixed(2).padStart(10)}`);
  });
  
  for (let i = 1; i < rates.length; i++) {
    const decreased = rates[i] < rates[i-1];
    const pctChange = ((rates[i-1] - rates[i]) / rates[i-1] * 100).toFixed(1);
    assert(decreased, 
      `速率应随浓度从${concentrations[i-1]}到${concentrations[i]}下降`,
      `${rates[i-1].toFixed(2)} > ${rates[i].toFixed(2)}`,
      `${rates[i-1].toFixed(2)} ${decreased ? '>' : '<='} ${rates[i].toFixed(2)} (变化: ${pctChange}%)`,
      `抑制剂浓度增加${concentrations[i]}mol/L时，填充速率应下降，实际下降${pctChange}%`
    );
  }
  
  const zeroRate = rates[0];
  const maxRate = rates[rates.length-1];
  const reductionPct = ((zeroRate - maxRate) / zeroRate * 100).toFixed(1);
  
  assert(maxRate < zeroRate * 0.5,
    '最大浓度(0.05mol/L)速率应低于无抑制剂的50%',
    `速率 < ${(zeroRate*0.5).toFixed(2)} nm/s`,
    `速率 = ${maxRate.toFixed(2)} nm/s (下降${reductionPct}%)`,
    '高浓度抑制剂应显著抑制填充速率'
  );
  
  const coverage005 = (50 * 0.05) / (1 + 50 * 0.05);
  assert(coverage005 > 0.7,
    '0.05mol/L时朗缪尔覆盖率应>70%',
    '覆盖率 > 70%',
    `覆盖率 = ${(coverage005*100).toFixed(1)}%`,
    '高浓度抑制剂应达到高表面覆盖率'
  );
}

async function testBug2_HighCurrentVoid() {
  console.log('─'.repeat(50));
  console.log('  测试2: 高电流密度下空洞形成');
  console.log('─'.repeat(50));
  console.log('  模型: 铜离子传输限制 + 深孔扩散系数修正');
  console.log('  验证: 高电流密度下应检测到空洞');
  console.log('');
  
  const gridWidth = 40;
  const gridHeight = 100;
  
  function simulateFilling(currentDensity, additiveConc) {
    const copper = Array(gridHeight).fill(null).map(() => Array(gridWidth).fill(0));
    const copperIon = Array(gridHeight).fill(null).map(() => Array(gridWidth).fill(0.25));
    
    for (let i = 0; i < gridWidth; i++) {
      copper[gridHeight - 1][i] = 1;
    }
    for (let j = 0; j < gridHeight; j++) {
      copper[j][0] = 1;
      copper[j][gridWidth - 1] = 1;
    }
    
    for (let step = 0; step < 2000; step++) {
      for (let j = 1; j < gridHeight - 1; j++) {
        for (let i = 1; i < gridWidth - 1; i++) {
          if (copper[j][i] >= 0.8) continue;
          
          let isSurface = false;
          const dirs = [[-1,0], [1,0], [0,-1], [0,1]];
          for (const [dx, dy] of dirs) {
            if (copper[j+dy] && copper[j+dy][i+dx] >= 0.8) {
              isSurface = true;
              break;
            }
          }
          
          if (isSurface) {
            const depthFactor = 1 - 0.2 * (j/gridHeight);
            const localCuIon = copperIon[j][i];
            const concentrationRatio = localCuIon / 0.25;
            const transportFactor = Math.min(concentrationRatio, depthFactor * concentrationRatio);
            
            const K = 50;
            const coverage = (K * additiveConc) / (1 + K * additiveConc);
            const inhibitionFactor = 1 - 0.95 * coverage;
            
            const baseRate = (currentDensity * 0.001 * 0.06355) / (2 * 96485 * 8960) * 1e9;
            const rate = baseRate * inhibitionFactor * transportFactor;
            copper[j][i] = Math.min(1, copper[j][i] + rate * 0.1 * 0.01);
          }
        }
      }
      
      for (let j = 0; j < gridHeight; j++) {
        for (let i = 1; i < gridWidth - 1; i++) {
          if (copper[j][i] >= 0.5) {
            copperIon[j][i] = 0;
            continue;
          }
          
          let consumption = 0;
          let isSurface = false;
          for (const [dx, dy] of [[-1,0], [1,0], [0,-1], [0,1]]) {
            const ny = j+dy, nx = i+dx;
            if (nx>0 && nx<gridWidth-1 && ny>=0 && ny<gridHeight && copper[ny][nx] >= 0.8) {
              isSurface = true;
              break;
            }
          }
          if (isSurface) consumption = 0.001 * copperIon[j][i] * (currentDensity/20);
          
          let laplacian = 0;
          if (j > 0 && copper[j-1][i] < 0.5) laplacian += copperIon[j-1][i] - copperIon[j][i];
          if (j < gridHeight-1 && copper[j+1][i] < 0.5) laplacian += copperIon[j+1][i] - copperIon[j][i];
          if (i > 1 && copper[j][i-1] < 0.5) laplacian += copperIon[j][i-1] - copperIon[j][i];
          if (i < gridWidth-2 && copper[j][i+1] < 0.5) laplacian += copperIon[j][i+1] - copperIon[j][i];
          
          const depthFactor = 1 - 0.2 * (j/gridHeight);
          copperIon[j][i] = Math.max(0.001, Math.min(0.3, copperIon[j][i] + 0.05 * depthFactor * laplacian - consumption));
          
          if (j === 0) copperIon[j][i] = 0.25;
        }
      }
    }
    
    return copper;
  }
  
  const testCases = [
    { current: 10, additive: 0.01, expectVoid: false, label: '低电流(10mA/cm²)' },
    { current: 20, additive: 0.01, expectVoid: false, label: '中电流(20mA/cm²)' },
    { current: 35, additive: 0.01, expectVoid: true, label: '高电流(35mA/cm²)' },
    { current: 50, additive: 0.01, expectVoid: true, label: '极高电流(50mA/cm²)' },
    { current: 50, additive: 0.001, expectVoid: true, label: '极高电流+低添加剂' },
  ];
  
  console.log('  工况                     | 空洞体积  | 预期空洞 | 结果');
  console.log('  ' + '-'.repeat(65));
  
  let topGrowthRate, bottomGrowthRate;
  testCases.forEach((tc, idx) => {
    const copper = simulateFilling(tc.current, tc.additive);
    const voidVol = detectVoidFromGrid(copper, gridWidth, gridHeight);
    const hasVoid = voidVol > 0;
    const passed = hasVoid === tc.expectVoid;
    
    const status = passed ? '✅' : '❌';
    console.log(`  ${tc.label.padEnd(24)} | ${voidVol.toString().padStart(8)} | ${tc.expectVoid ? '是'.padStart(6) : '否'.padStart(6)} | ${status}`);
    
    if (idx === 0) {
      topGrowthRate = simulateGrowthRate(tc.additive, tc.current, 0);
      bottomGrowthRate = simulateGrowthRate(tc.additive, tc.current, 0.9);
    }
    
    assert(passed,
      `测试2.${idx+1}: ${tc.label}`,
      tc.expectVoid ? '检测到空洞' : '无空洞',
      hasVoid ? `检测到空洞(体积=${voidVol})` : '无空洞',
      tc.expectVoid ? 
        '高电流密度下铜离子传输受限，顶部快速生长导致夹断形成空洞' : 
        '低/中电流密度下传输充足，应实现自底向上填充'
    );
  });
  
  assert(topGrowthRate > bottomGrowthRate * 1.1,
    '测试2.6: 孔口生长速率应高于孔底(传输限制效应)',
    `孔口速率 > 孔底速率`,
    `孔口=${topGrowthRate.toFixed(4)} nm/s, 孔底=${bottomGrowthRate.toFixed(4)} nm/s`,
    '深孔内扩散受限，孔底离子浓度低导致生长速率下降'
  );
  
  const rateRatio = bottomGrowthRate / topGrowthRate;
  assert(rateRatio < 0.9,
    '测试2.7: 深孔生长速率衰减应>10%',
    `孔底/孔口速率比 < 0.9`,
    `速率比 = ${rateRatio.toFixed(3)}`,
    '深孔传输限制应显著降低孔底生长速率'
  );
}

async function testBug3_QuantitativeSnapshot() {
  console.log('─'.repeat(50));
  console.log('  测试3: 后端快照定量数据验证');
  console.log('─'.repeat(50));
  console.log('  验证: 快照API是否返回空洞体积等定量数据');
  console.log('');
  
  const httpGet = (url) => {
    return new Promise((resolve, reject) => {
      const req = require('http').get(url, {
        headers: { 'Accept': 'application/json' }
      }, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try { 
            resolve(data ? JSON.parse(data) : {}); 
          } catch(e) { 
            reject(new Error(`Parse error: ${e.message}\nData: ${data.substring(0, 200)}`)); 
          }
        });
      });
      req.on('error', reject);
      req.setTimeout(5000, () => { req.destroy(); reject(new Error('Timeout')); });
    });
  };
  
  const httpPost = (url, body) => {
    return new Promise((resolve, reject) => {
      const data = JSON.stringify(body);
      const req = require('http').request({
        hostname: 'localhost',
        port: 3000,
        path: url,
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data)
        },
        timeout: 5000
      }, (res) => {
        let resData = '';
        res.on('data', chunk => resData += chunk);
        res.on('end', () => {
          try { 
            resolve(resData ? JSON.parse(resData) : {}); 
          } catch(e) { 
            reject(new Error(`Parse error: ${e.message}\nData: ${resData.substring(0, 200)}`)); 
          }
        });
      });
      req.on('error', reject);
      req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
      req.write(data);
      req.end();
    });
  };
  
  try {
    const simName = `测试-${Date.now()}`;
    const sim = await httpPost('/api/simulations', {
      name: simName,
      current_density: 35,
      additive_concentration: 0.01
    });
    
    assert(sim.id > 0,
      '3.1: 创建模拟记录成功',
      '返回有效的模拟ID',
      `ID = ${sim.id}`,
      '模拟记录应成功创建并返回ID'
    );
    
    const snapshot = await httpPost('/api/snapshots', {
      simulation_id: sim.id,
      time_step: 100,
      fill_percentage: 45.5,
      has_void: true,
      void_volume: 1250,
      void_percentage: 3.2,
      avg_additive_concentration: 0.0085,
      avg_copper_ion_concentration: 0.18,
      min_copper_ion_concentration: 0.08,
      uniformity_index: 1.35,
      bottom_fill_percentage: 72.0,
      middle_fill_percentage: 45.0,
      top_fill_percentage: 28.0,
      copper_data: [[0,1],[1,0]],
      additive_data: [[0.01,0.01],[0.01,0.01]],
      copper_ion_data: [[0.25,0.25],[0.25,0.25]]
    });
    
    assert(snapshot.id > 0,
      '3.2: 保存包含定量数据的快照成功',
      '返回有效的快照ID',
      `ID = ${snapshot.id}`,
      '包含定量数据的快照应成功保存'
    );
    
    const snapshots = await httpGet(`http://localhost:3000/api/simulations/${sim.id}/snapshots`);
    
    assert(snapshots.length > 0,
      '3.3: 查询快照列表返回数据',
      '快照数量 > 0',
      `数量 = ${snapshots.length}`,
      '应能查询到刚保存的快照'
    );
    
    if (snapshots.length > 0) {
      const s = snapshots[0];
      
      assert(s.void_volume !== undefined,
        '3.4: 快照包含void_volume字段',
        '字段存在',
        `void_volume = ${s.void_volume}`,
        '快照应包含空洞体积数值'
      );
      
      assert(typeof s.void_volume === 'number',
        '3.5: void_volume是数值类型',
        '类型 = number',
        `类型 = ${typeof s.void_volume}`,
        '空洞体积应为数值类型'
      );
      
      assert(s.void_volume === 1250,
        '3.6: void_volume值正确',
        '值 = 1250',
        `值 = ${s.void_volume}`,
        '空洞体积数值应与输入一致'
      );
      
      assert(s.void_percentage !== undefined,
        '3.7: 快照包含void_percentage字段',
        '字段存在',
        `void_percentage = ${s.void_percentage}`,
        '快照应包含空洞百分比'
      );
      
      assert(s.uniformity_index !== undefined,
        '3.8: 快照包含uniformity_index字段',
        '字段存在',
        `uniformity_index = ${s.uniformity_index}`,
        '快照应包含填充均匀性指数'
      );
      
      assert(s.bottom_fill_percentage !== undefined,
        '3.9: 快照包含bottom_fill_percentage字段',
        '字段存在',
        `bottom_fill_percentage = ${s.bottom_fill_percentage}`,
        '快照应包含各区域填充率'
      );
      
      assert(s.avg_copper_ion_concentration !== undefined,
        '3.10: 快照包含avg_copper_ion_concentration字段',
        '字段存在',
        `avg_copper_ion_concentration = ${s.avg_copper_ion_concentration}`,
        '快照应包含铜离子浓度统计'
      );
      
      assert(s.copper_ion_data !== undefined && s.copper_ion_data !== null,
        '3.11: 快照包含copper_ion_data字段',
        '字段存在且非空',
        s.copper_ion_data ? '存在' : '不存在',
        '快照应包含铜离子浓度场数据'
      );
    }
    
    try {
      const metrics = await httpGet(`http://localhost:3000/api/snapshots/${snapshot.id}/metrics`);
      
      assert(metrics.void_volume === 1250,
        '3.12: /metrics端点返回正确void_volume',
        '值 = 1250',
        `值 = ${metrics.void_volume}`,
        'metrics端点应正确返回定量数据'
      );
      
      assert(!metrics.copper_data,
        '3.13: /metrics端点不返回原始网格数据',
        '无copper_data字段',
        metrics.copper_data ? '包含copper_data' : '不含copper_data',
        'metrics端点应只返回定量数据，不含原始网格'
      );
      
    } catch (e) {
      assert(false,
        '3.12: /metrics端点可用',
        '端点正常响应',
        `错误: ${e.message}`,
        '新增的metrics端点应正常工作'
      );
    }
    
  } catch (e) {
    assert(false,
      '3.0: 后端API连接成功',
      'API正常响应',
      `错误: ${e.message}`,
      '请确保服务器在localhost:3000运行'
    );
  }
}

runAllTests().catch(console.error);
