const GRID_WIDTH = 40;
const GRID_HEIGHT = 100;
const BULK_CU_CONCENTRATION = 0.25;
const ADSORPTION_EQUILIBRIUM_K = 50;
const STERIC_HINDRANCE_COEFF = 2.5;
const MOBILITY = 0.1;
const FARADAY = 96485;
const MOLAR_MASS_CU = 0.06355;
const DENSITY_CU = 8960;
const DIFFUSION_COEFF_ADDITIVE = 5e-10;
const DIFFUSION_COEFF_CU = 7e-10;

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
    
    calculateMassTransportLimit(localCuIon, depthFactor) {
        const concentrationRatio = localCuIon / BULK_CU_CONCENTRATION;
        return Math.min(1, depthFactor * concentrationRatio);
    }
    
    calculateDepositionRate(i, j, phaseField, additiveField, copperIonField, curvature, currentDensity) {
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
        const baseRate = (currentDensity * 0.001 * MOLAR_MASS_CU) / (2 * FARADAY * DENSITY_CU) * 1e9;
        
        const coverage = this.calculateAdsorptionCoverage(additiveField[j][i]);
        const inhibitionFactor = this.calculateInhibitionFactor(coverage);
        
        const transportLimit = this.calculateMassTransportLimit(copperIonField[j][i], depthFactor);
        const curvatureEffect = 1 + 0.3 * curvature;
        
        const gradientEnergy = 0.05;
        const phaseFieldForce = -gradientEnergy * (phaseField[j][i] - 0.5) * (1 - phaseField[j][i]);
        
        return baseRate * inhibitionFactor * transportLimit * curvatureEffect + MOBILITY * phaseFieldForce;
    }
    
    evolvePhaseField(phaseField, additiveField, copperIonField, dt, currentDensity) {
        const newPhase = Array(this.height).fill(null).map(() => Array(this.width).fill(0));
        
        this.tracker.updateInterface(phaseField);
        
        for (let j = 0; j < this.height; j++) {
            for (let i = 0; i < this.width; i++) {
                const curvature = this.tracker.curvatureField[j][i];
                const rate = this.calculateDepositionRate(i, j, phaseField, additiveField, copperIonField, curvature, currentDensity);
                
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
    
    evolveAdditive(phaseField, additiveField, additiveConcentration, dt) {
        const newAdditive = Array(this.height).fill(null).map(() => Array(this.width).fill(0));
        
        for (let j = 0; j < this.height; j++) {
            for (let i = 0; i < this.width; i++) {
                if (phaseField[j][i] > 0.8) {
                    newAdditive[j][i] = 0;
                    continue;
                }
                
                const effectiveDiffusion = this.diffusion.calculateEffectiveDiffusion(DIFFUSION_COEFF_ADDITIVE, i, j, phaseField);
                
                let laplacian = 0;
                if (j > 0 && phaseField[j-1][i] < 0.8) laplacian += additiveField[j-1][i] - additiveField[j][i];
                if (j < this.height - 1 && phaseField[j+1][i] < 0.8) laplacian += additiveField[j+1][i] - additiveField[j][i];
                if (i > 0 && phaseField[j][i-1] < 0.8) laplacian += additiveField[j][i-1] - additiveField[j][i];
                if (i < this.width - 1 && phaseField[j][i+1] < 0.8) laplacian += additiveField[j][i+1] - additiveField[j][i];
                
                const nearInterface = Math.abs(phaseField[j][i] - 0.5) < 0.5;
                const consumption = nearInterface ? 0.001 * additiveField[j][i] : 0;
                
                const diffusionRate = 0.05 * effectiveDiffusion / DIFFUSION_COEFF_ADDITIVE;
                newAdditive[j][i] = additiveField[j][i] + diffusionRate * laplacian - consumption;
                
                if (j === 0) newAdditive[j][i] = additiveConcentration;
                newAdditive[j][i] = Math.max(0, Math.min(additiveConcentration * 1.5, newAdditive[j][i]));
            }
        }
        
        return newAdditive;
    }
    
    evolveCopperIon(phaseField, copperIonField, currentDensity, dt) {
        const newCuIon = Array(this.height).fill(null).map(() => Array(this.width).fill(0));
        
        for (let j = 0; j < this.height; j++) {
            for (let i = 0; i < this.width; i++) {
                if (phaseField[j][i] > 0.8) {
                    newCuIon[j][i] = 0;
                    continue;
                }
                
                const effectiveDiffusion = this.diffusion.calculateEffectiveDiffusion(DIFFUSION_COEFF_CU, i, j, phaseField);
                
                let laplacian = 0;
                if (j > 0 && phaseField[j-1][i] < 0.8) laplacian += copperIonField[j-1][i] - copperIonField[j][i];
                if (j < this.height - 1 && phaseField[j+1][i] < 0.8) laplacian += copperIonField[j+1][i] - copperIonField[j][i];
                if (i > 0 && phaseField[j][i-1] < 0.8) laplacian += copperIonField[j][i-1] - copperIonField[j][i];
                if (i < this.width - 1 && phaseField[j][i+1] < 0.8) laplacian += copperIonField[j][i+1] - copperIonField[j][i];
                
                let consumption = 0;
                let isSurface = false;
                const directions = [[-1,0], [1,0], [0,-1], [0,1]];
                for (const [dx, dy] of directions) {
                    const ny = j + dy, nx = i + dx;
                    if (nx >= 0 && nx < this.width && ny >= 0 && ny < this.height && phaseField[ny][nx] >= 0.8) {
                        isSurface = true;
                        break;
                    }
                }
                if (isSurface) consumption = 0.0005 * copperIonField[j][i] * (currentDensity / 20);
                
                const diffusionRate = 0.05 * effectiveDiffusion / DIFFUSION_COEFF_CU;
                newCuIon[j][i] = copperIonField[j][i] + diffusionRate * laplacian - consumption;
                
                if (j === 0) newCuIon[j][i] = BULK_CU_CONCENTRATION;
                newCuIon[j][i] = Math.max(0.01 * BULK_CU_CONCENTRATION, Math.min(BULK_CU_CONCENTRATION * 1.2, newCuIon[j][i]));
            }
        }
        
        return newCuIon;
    }
}

let phaseField = [];
let additiveField = [];
let copperIonField = [];
let model = null;
let voidAnalyzer = null;
let currentDensity = 20;
let additiveConcentration = 0.01;
let timeStep = 0;
let isRunning = false;
let animationId = null;
let stepsPerBatch = 5;
let resolution = 6;

function initGrids() {
    phaseField = Array(GRID_HEIGHT).fill(null).map(() => Array(GRID_WIDTH).fill(0));
    additiveField = Array(GRID_HEIGHT).fill(null).map(() => Array(GRID_WIDTH).fill(additiveConcentration));
    copperIonField = Array(GRID_HEIGHT).fill(null).map(() => Array(GRID_WIDTH).fill(BULK_CU_CONCENTRATION));
    
    for (let i = 0; i < GRID_WIDTH; i++) {
        phaseField[GRID_HEIGHT - 1][i] = 1;
    }
    for (let j = 0; j < GRID_HEIGHT; j++) {
        phaseField[j][0] = 1;
        phaseField[j][GRID_WIDTH - 1] = 1;
    }
    
    model = new ElectroplatingModel(GRID_WIDTH, GRID_HEIGHT);
    voidAnalyzer = new VoidAnalyzer(GRID_WIDTH, GRID_HEIGHT);
}

function calculateFillPercentage() {
    let total = 0;
    let filled = 0;
    
    for (let j = 0; j < GRID_HEIGHT; j++) {
        for (let i = 0; i < GRID_WIDTH; i++) {
            if (i > 0 && i < GRID_WIDTH - 1 && j < GRID_HEIGHT - 1) {
                total++;
                if (phaseField[j][i] >= 0.8) filled++;
            }
        }
    }
    
    return (filled / total) * 100;
}

function calculateQuantitativeMetrics() {
    const voidAnalysis = voidAnalyzer.detectAndQuantify(phaseField);
    
    let avgAdditive = 0;
    let avgCuIon = 0;
    let minCuIon = BULK_CU_CONCENTRATION;
    let fluidCount = 0;
    
    let bottomFill = 0;
    let middleFill = 0;
    let topFill = 0;
    let bottomCount = 0;
    let middleCount = 0;
    let topCount = 0;
    
    for (let j = 0; j < GRID_HEIGHT; j++) {
        for (let i = 1; i < GRID_WIDTH - 1; i++) {
            if (j < GRID_HEIGHT - 1) {
                if (phaseField[j][i] < 0.8) {
                    avgAdditive += additiveField[j][i];
                    avgCuIon += copperIonField[j][i];
                    minCuIon = Math.min(minCuIon, copperIonField[j][i]);
                    fluidCount++;
                }
                
                const region = j / GRID_HEIGHT;
                if (region < 0.33) {
                    topCount++;
                    if (phaseField[j][i] >= 0.8) topFill++;
                } else if (region < 0.66) {
                    middleCount++;
                    if (phaseField[j][i] >= 0.8) middleFill++;
                } else {
                    bottomCount++;
                    if (phaseField[j][i] >= 0.8) bottomFill++;
                }
            }
        }
    }
    
    avgAdditive = fluidCount > 0 ? avgAdditive / fluidCount : 0;
    avgCuIon = fluidCount > 0 ? avgCuIon / fluidCount : BULK_CU_CONCENTRATION;
    
    const uniformity = bottomCount > 0 && topCount > 0 ? 
        (bottomFill / bottomCount) / (topFill / topCount + 0.01) : 1;
    
    const totalVoidVolume = voidAnalysis.voidVolume * resolution * resolution;
    const interfacePointCount = model.tracker.getInterfaceCount();
    
    return {
        hasVoid: voidAnalysis.hasVoid,
        voidVolume: totalVoidVolume,
        voidCount: voidAnalysis.voidCount,
        maxVoidVolume: voidAnalysis.maxVoidVolume,
        maxVoidDepth: voidAnalysis.maxVoidDepth,
        voidPercentage: (voidAnalysis.voidVolume / (GRID_WIDTH * GRID_HEIGHT)) * 100,
        avgAdditiveConcentration: avgAdditive,
        avgCopperIonConcentration: avgCuIon,
        minCopperIonConcentration: minCuIon,
        bottomFillPercentage: bottomCount > 0 ? (bottomFill / bottomCount) * 100 : 0,
        middleFillPercentage: middleCount > 0 ? (middleFill / middleCount) * 100 : 0,
        topFillPercentage: topCount > 0 ? (topFill / topCount) * 100 : 0,
        uniformityIndex: Math.min(uniformity, 2),
        interfacePointCount: interfacePointCount
    };
}

function simulateBatch() {
    if (!isRunning) return;
    
    const dt = 0.1;
    
    for (let step = 0; step < stepsPerBatch; step++) {
        timeStep++;
        
        phaseField = model.evolvePhaseField(phaseField, additiveField, copperIonField, dt, currentDensity);
        additiveField = model.evolveAdditive(phaseField, additiveField, additiveConcentration, dt);
        copperIonField = model.evolveCopperIon(phaseField, copperIonField, currentDensity, dt);
        
        const fillPct = calculateFillPercentage();
        if (fillPct >= 99.9) {
            isRunning = false;
            self.postMessage({
                type: 'complete',
                timeStep,
                fillPercentage: fillPct
            });
            break;
        }
    }
    
    const fillPct = calculateFillPercentage();
    const metrics = calculateQuantitativeMetrics();
    
    self.postMessage({
        type: 'update',
        timeStep,
        fillPercentage: fillPct,
        phaseField,
        additiveField,
        copperIonField,
        metrics
    });
    
    if (isRunning) {
        animationId = setTimeout(simulateBatch, 0);
    }
}

self.onmessage = function(e) {
    const message = e.data;
    
    switch (message.type) {
        case 'init':
            currentDensity = message.currentDensity || 20;
            additiveConcentration = message.additiveConcentration || 0.01;
            resolution = message.resolution || 6;
            stepsPerBatch = message.stepsPerBatch || 5;
            initGrids();
            self.postMessage({
                type: 'initialized',
                phaseField,
                additiveField,
                copperIonField,
                gridWidth: GRID_WIDTH,
                gridHeight: GRID_HEIGHT
            });
            break;
            
        case 'start':
            if (!isRunning) {
                isRunning = true;
                simulateBatch();
            }
            break;
            
        case 'pause':
            isRunning = false;
            if (animationId) {
                clearTimeout(animationId);
                animationId = null;
            }
            self.postMessage({ type: 'paused' });
            break;
            
        case 'reset':
            isRunning = false;
            if (animationId) {
                clearTimeout(animationId);
                animationId = null;
            }
            timeStep = 0;
            initGrids();
            const metrics = calculateQuantitativeMetrics();
            self.postMessage({
                type: 'reset',
                phaseField,
                additiveField,
                copperIonField,
                metrics
            });
            break;
            
        case 'updateParams':
            currentDensity = message.currentDensity;
            additiveConcentration = message.additiveConcentration;
            break;
            
        case 'getState':
            self.postMessage({
                type: 'state',
                phaseField,
                additiveField,
                copperIonField,
                timeStep,
                isRunning,
                fillPercentage: calculateFillPercentage(),
                metrics: calculateQuantitativeMetrics()
            });
            break;
            
        case 'setState':
            phaseField = message.phaseField;
            additiveField = message.additiveField;
            copperIonField = message.copperIonData || copperIonField;
            timeStep = message.timeStep || 0;
            model.tracker.updateInterface(phaseField);
            self.postMessage({ type: 'stateLoaded' });
            break;
            
        case 'setStepsPerBatch':
            stepsPerBatch = message.stepsPerBatch || 5;
            break;
    }
};

self.addEventListener('error', function(e) {
    self.postMessage({
        type: 'error',
        message: e.message,
        filename: e.filename,
        lineno: e.lineno
    });
});
