/**
 * OVO-SIM: Thermodynamic Egg Baking & Coagulation Simulator
 * Solves 1D Spherical Heat Transfer & Arrhenius Denaturation Kinetics
 */

// --- Global Simulation State ---
let simTime = 0;              // Current simulation time in seconds
let isPlaying = false;        // Playing state
let animationId = null;       // RequestAnimationFrame ID
let currentView = 'temp';     // View mode: 'temp' or 'coag'
let eggRadius = 0.020;        // Egg radius in meters (2.0 cm)
let initTemp = 5.0;           // Initial temperature of egg in °C
let convectionH = 1000.0;     // Heat transfer coefficient (W/m²·K)
let simSpeed = 20;            // Steps run per animation frame (20x relative time)

// Passive cooling parameters
let isPassiveCooling = false;  // Passive cooling mode flag
let waterVolumeMl = 250;       // Passive water bath volume in ml
let initialWaterTemp = 100.0;  // Initial passive water temperature in °C
let roomTemp = 20.0;           // Room temperature in °C
let vesselInsulationK = 1.5;   // Heat loss coefficient to ambient (W/K)
let waterTemp = 100.0;         // Current water temperature in °C

// Carry-over cooking parameters
let isCarryOverEnabled = false; // Carry-over resting flag
let activeHeatTimeSec = 200;    // Active heat duration in seconds (default 3.3m)
let restConvectionH = 15.0;     // Rest phase convection (W/m²·K)
let restAmbientTemp = 20.0;     // Rest phase ambient temp (°C)

// Numerical Discretization Parameters
const N = 40;                 // Number of radial grid points
let T = new Float64Array(N + 1);    // Temperature array (°C)
let theta = new Float64Array(N + 1); // Coagulation state [0, 1]
let dr = eggRadius / N;

// Thermal properties of egg parts (initialized to default inputs)
let props = {
    yolk: { k: 0.34, cp: 3400, rho: 1025 },
    white: { k: 0.58, cp: 3700, rho: 1030 },
    skin: { k: 1.50, cp: 800, rho: 2000 }
};

// History logging for Chart.js
let history = {
    time: [],         // in minutes
    tempCenter: [],
    tempMiddle: [],
    tempSurface: [],
    tempAmbient: [],
    coagCenter: [],
    coagMiddle: []
};

// Chart references
let chartTemp = null;
let chartCoag = null;
let chartSpatial = null;
let chartComparison = null;

// --- Interactive Curve Editor (Ambient Temperature Profile) ---
const curveCanvas = document.getElementById('curve-canvas');
const curveCtx = curveCanvas.getContext('2d');
let totalSimTimeSec = 15 * 60; // Total simulation duration (configurable)

// Curve control points: x relative to canvas width [0, 1], y relative to canvas height [0, 1]
// (0,0) is bottom-left, (1,1) is top-right.
// Standard soft-boiled is constant 100°C.
let curvePoints = [
    { x: 0.0, y: 100 / 250 },
    { x: 1.0, y: 100 / 250 }
];
let activePointIdx = null;

// Initialize Curve Editor
function initCurveEditor() {
    drawCurveEditor();
    
    // Mouse interaction for curve editing
    curveCanvas.addEventListener('mousedown', (e) => {
        const rect = curveCanvas.getBoundingClientRect();
        const mouseX = (e.clientX - rect.left) / rect.width;
        const mouseY = 1.0 - (e.clientY - rect.top) / rect.height; // Invert Y
        
        // Find if we clicked close to a control point
        activePointIdx = findClosestPoint(mouseX, mouseY);
        
        if (activePointIdx !== null) {
            // Right-click or control-click to delete point (except first and last)
            if (e.button === 2 || e.ctrlKey) {
                if (activePointIdx !== 0 && activePointIdx !== curvePoints.length - 1) {
                    curvePoints.splice(activePointIdx, 1);
                    activePointIdx = null;
                    drawCurveEditor();
                }
                e.preventDefault();
                return;
            }
        }
    });

    curveCanvas.addEventListener('mousemove', (e) => {
        if (activePointIdx === null) return;
        const rect = curveCanvas.getBoundingClientRect();
        const mouseX = Math.max(0.0, Math.min(1.0, (e.clientX - rect.left) / rect.width));
        const mouseY = Math.max(0.0, Math.min(1.0, 1.0 - (e.clientY - rect.top) / rect.height));
        
        const pt = curvePoints[activePointIdx];
        pt.y = mouseY;
        
        // Constrain X sorting
        if (activePointIdx !== 0 && activePointIdx !== curvePoints.length - 1) {
            const minX = curvePoints[activePointIdx - 1].x + 0.02;
            const maxX = curvePoints[activePointIdx + 1].x - 0.02;
            pt.x = Math.max(minX, Math.min(maxX, mouseX));
        }
        
        drawCurveEditor();
        updateCurveStats();
    });

    curveCanvas.addEventListener('mouseup', () => {
        activePointIdx = null;
    });

    curveCanvas.addEventListener('mouseleave', () => {
        activePointIdx = null;
    });

    // Double click to add node
    curveCanvas.addEventListener('dblclick', (e) => {
        const rect = curveCanvas.getBoundingClientRect();
        const mouseX = (e.clientX - rect.left) / rect.width;
        const mouseY = 1.0 - (e.clientY - rect.top) / rect.height;
        
        // Insert point in sorted position
        let insertIdx = 1;
        for (let i = 0; i < curvePoints.length; i++) {
            if (curvePoints[i].x > mouseX) {
                insertIdx = i;
                break;
            }
        }
        
        curvePoints.splice(insertIdx, 0, { x: mouseX, y: mouseY });
        drawCurveEditor();
        updateCurveStats();
    });

    // Prevent default context menu
    curveCanvas.addEventListener('contextmenu', e => e.preventDefault());
}

function findClosestPoint(x, y) {
    let closestIdx = null;
    let minDist = 0.06; // threshold distance
    
    for (let i = 0; i < curvePoints.length; i++) {
        const dx = curvePoints[i].x - x;
        const dy = curvePoints[i].y - y;
        const dist = Math.sqrt(dx*dx + dy*dy);
        if (dist < minDist) {
            minDist = dist;
            closestIdx = i;
        }
    }
    return closestIdx;
}

// Draw Curve Editor Grid & Control Points
function drawCurveEditor() {
    const w = curveCanvas.width;
    const h = curveCanvas.height;
    curveCtx.clearRect(0, 0, w, h);
    
    // Draw Grid Lines (horizontal every 50 degrees, vertical every 3 minutes)
    curveCtx.strokeStyle = 'rgba(39, 53, 84, 0.4)';
    curveCtx.lineWidth = 1;
    curveCtx.fillStyle = 'rgba(148, 163, 184, 0.4)';
    curveCtx.font = '9px JetBrains Mono';
    
    for (let temp = 50; temp <= 250; temp += 50) {
        const y = h - (temp / 250) * h;
        curveCtx.beginPath();
        curveCtx.moveTo(0, y);
        curveCtx.lineTo(w, y);
        curveCtx.stroke();
        curveCtx.fillText(`${temp}°C`, 5, y - 3);
    }
    
    const durationMin = totalSimTimeSec / 60;
    const stepMin = durationMin / 5;
    for (let min = stepMin; min <= durationMin; min += stepMin) {
        const x = (min / durationMin) * w;
        curveCtx.beginPath();
        curveCtx.moveTo(x, 0);
        curveCtx.lineTo(x, h);
        curveCtx.stroke();
        curveCtx.fillText(`${Math.round(min)}m`, x + 3, h - 5);
    }
    
    // Draw shading under curve
    curveCtx.beginPath();
    curveCtx.moveTo(0, h);
    for (let i = 0; i < curvePoints.length; i++) {
        const pt = curvePoints[i];
        curveCtx.lineTo(pt.x * w, h - pt.y * h);
    }
    curveCtx.lineTo(w, h);
    curveCtx.closePath();
    let fillGrad = curveCtx.createLinearGradient(0, 0, 0, h);
    fillGrad.addColorStop(0, 'rgba(255, 123, 0, 0.2)');
    fillGrad.addColorStop(1, 'rgba(255, 123, 0, 0.0)');
    curveCtx.fillStyle = fillGrad;
    curveCtx.fill();
    
    // Draw curve line
    curveCtx.beginPath();
    curveCtx.strokeStyle = '#ff7b00';
    curveCtx.lineWidth = 3;
    curveCtx.shadowColor = 'rgba(255, 123, 0, 0.5)';
    curveCtx.shadowBlur = 4;
    for (let i = 0; i < curvePoints.length; i++) {
        const pt = curvePoints[i];
        if (i === 0) curveCtx.moveTo(pt.x * w, h - pt.y * h);
        else curveCtx.lineTo(pt.x * w, h - pt.y * h);
    }
    curveCtx.stroke();
    curveCtx.shadowBlur = 0; // reset
    
    // Draw Control Points
    for (let i = 0; i < curvePoints.length; i++) {
        const pt = curvePoints[i];
        curveCtx.beginPath();
        curveCtx.arc(pt.x * w, h - pt.y * h, 6, 0, Math.PI * 2);
        curveCtx.fillStyle = '#ffc837';
        curveCtx.strokeStyle = '#131a2c';
        curveCtx.lineWidth = 1.5;
        curveCtx.fill();
        curveCtx.stroke();
    }
}

function updateCurveStats() {
    let maxTemp = 0;
    for (let pt of curvePoints) {
        const temp = pt.y * 250;
        if (temp > maxTemp) maxTemp = temp;
    }
    document.getElementById('val-max-temp').innerText = `${Math.round(maxTemp)}°C`;
}

// Retrieve interpolated ambient temperature at current simulation time
function getAmbientTemp(tSec) {
    if (isPassiveCooling) return waterTemp;
    const tFrac = Math.max(0.0, Math.min(1.0, tSec / totalSimTimeSec));
    
    // Find surrounding control points
    let pLeft = curvePoints[0];
    let pRight = curvePoints[curvePoints.length - 1];
    
    for (let i = 0; i < curvePoints.length - 1; i++) {
        if (curvePoints[i].x <= tFrac && curvePoints[i+1].x >= tFrac) {
            pLeft = curvePoints[i];
            pRight = curvePoints[i+1];
            break;
        }
    }
    
    const dx = pRight.x - pLeft.x;
    if (dx === 0) return pLeft.y * 250;
    
    const weight = (tFrac - pLeft.x) / dx;
    const yInterp = pLeft.y + weight * (pRight.y - pLeft.y);
    return yInterp * 250; // Map back to 0-250 range
}


// --- Numerical Simulation Engine ---

// Read parameters from UI
function readParameters() {
    const eggWeightG = parseFloat(document.getElementById('input-egg-weight').value);
    
    // Calculate dynamic average density based on the current advanced values of yolk, white, and skin
    const rhoYolk = parseFloat(document.getElementById('input-rho-yolk').value);  // kg/m^3
    const rhoWhite = parseFloat(document.getElementById('input-rho-white').value); // kg/m^3
    const rhoSkin = parseFloat(document.getElementById('input-rho-skin').value);   // kg/m^3
    
    // Volume fractions:
    // yolk (0 to 0.50 radius) -> (0.50)^3 = 0.125
    // white (0.50 to 0.95 radius) -> (0.95)^3 - (0.50)^3 = 0.732375
    // skin (0.95 to 1.00 radius) -> 1.0 - (0.95)^3 = 0.142625
    const avgDensityKgM3 = 0.125 * rhoYolk + 0.732375 * rhoWhite + 0.142625 * rhoSkin;
    const avgDensityGCm3 = avgDensityKgM3 / 1000.0;
    
    const volumeCm3 = eggWeightG / avgDensityGCm3;
    const eggRadiusCm = Math.pow((3.0 * volumeCm3) / (4.0 * Math.PI), 1.0 / 3.0);
    eggRadius = eggRadiusCm / 100.0; // cm to m
    
    // Update the UI label to show the calculated radius
    const lblCalculatedRadius = document.getElementById('lbl-calculated-radius');
    if (lblCalculatedRadius) {
        lblCalculatedRadius.innerText = `(Radius: ${eggRadiusCm.toFixed(2)} cm)`;
    }

    initTemp = parseFloat(document.getElementById('input-init-temp').value);
    
    // Read total simulation duration
    const durationMin = parseInt(document.getElementById('input-total-time').value);
    totalSimTimeSec = durationMin * 60;
    
    const preset = document.getElementById('preset-select').value;
    if (preset === 'passive-cooling') {
        isPassiveCooling = true;
        convectionH = 1000.0; // Water convection coefficient is high
        waterVolumeMl = parseFloat(document.getElementById('input-water-vol').value);
        initialWaterTemp = parseFloat(document.getElementById('input-water-temp').value);
        roomTemp = parseFloat(document.getElementById('input-room-temp').value);
        vesselInsulationK = parseFloat(document.getElementById('select-insulation').value);
        
        isCarryOverEnabled = false;
    } else {
        isPassiveCooling = false;
        convectionH = parseFloat(document.getElementById('input-h').value);
        
        isCarryOverEnabled = document.getElementById('check-carryover').checked;
        activeHeatTimeSec = parseFloat(document.getElementById('input-heat-time').value) * 60;
        const restVal = document.getElementById('select-rest-medium').value.split('_');
        restConvectionH = parseFloat(restVal[0]);
        restAmbientTemp = parseFloat(restVal[1]);
    }
    
    props.yolk.k = parseFloat(document.getElementById('input-k-yolk').value);
    props.yolk.cp = parseFloat(document.getElementById('input-cp-yolk').value);
    props.yolk.rho = parseFloat(document.getElementById('input-rho-yolk').value);

    props.white.k = parseFloat(document.getElementById('input-k-white').value);
    props.white.cp = parseFloat(document.getElementById('input-cp-white').value);
    props.white.rho = parseFloat(document.getElementById('input-rho-white').value);

    props.skin.k = parseFloat(document.getElementById('input-k-skin').value);
    props.skin.cp = parseFloat(document.getElementById('input-cp-skin').value);
    props.skin.rho = parseFloat(document.getElementById('input-rho-skin').value);
    
    dr = eggRadius / N;
}

// Sweep calculations for Comparison Chart (Dynamic X-Y chart)
function calculateSteamingComparisonSweep(eggWeightG) {
    const N_sweep = 20; // Optimized size for background sweep to ensure sub-millisecond execution
    const propsSweep = {
        yolk: { k: parseFloat(document.getElementById('input-k-yolk').value), cp: parseFloat(document.getElementById('input-cp-yolk').value), rho: parseFloat(document.getElementById('input-rho-yolk').value) },
        white: { k: parseFloat(document.getElementById('input-k-white').value), cp: parseFloat(document.getElementById('input-cp-white').value), rho: parseFloat(document.getElementById('input-rho-white').value) },
        skin: { k: parseFloat(document.getElementById('input-k-skin').value), cp: parseFloat(document.getElementById('input-cp-skin').value), rho: parseFloat(document.getElementById('input-rho-skin').value) }
    };
    
    // Calculate average density
    const avgDensity = 0.125 * propsSweep.yolk.rho + 0.732375 * propsSweep.white.rho + 0.142625 * propsSweep.skin.rho;
    const avgDensityGCm3 = avgDensity / 1000.0;
    const volumeCm3 = eggWeightG / avgDensityGCm3;
    const eggRadiusCm = Math.pow((3.0 * volumeCm3) / (4.0 * Math.PI), 1.0 / 3.0);
    const radius = eggRadiusCm / 100.0; // meters
    const drSweep = radius / N_sweep;
    
    // Build properties arrays
    const k = new Float64Array(N_sweep + 1);
    const cp = new Float64Array(N_sweep + 1);
    const rho = new Float64Array(N_sweep + 1);
    const isYolk = new Uint8Array(N_sweep + 1);
    const isWhite = new Uint8Array(N_sweep + 1);
    
    for (let i = 0; i <= N_sweep; i++) {
        const fraction = i / N_sweep;
        let mat = 'skin';
        if (fraction <= 0.50) {
            mat = 'yolk';
            isYolk[i] = 1;
        } else if (fraction <= 0.95) {
            mat = 'white';
            isWhite[i] = 1;
        }
        k[i] = propsSweep[mat].k;
        cp[i] = propsSweep[mat].cp;
        rho[i] = propsSweep[mat].rho;
    }
    
    // Precompute harmonic means
    const k_half = new Float64Array(N_sweep);
    for (let i = 0; i < N_sweep; i++) {
        k_half[i] = 2.0 * k[i] * k[i+1] / (k[i] + k[i+1]);
    }
    
    const maxH = 1200.0; // max steam convection
    
    // Calculate stable dt
    let minDt = 0.2;
    for (let i = 0; i <= N_sweep; i++) {
        const alpha = k[i] / (rho[i] * cp[i]);
        const dtCenter = (drSweep * drSweep) / (6 * alpha);
        if (dtCenter < minDt) minDt = dtCenter;
    }
    const alphaSkin = propsSweep.skin.k / (propsSweep.skin.rho * propsSweep.skin.cp);
    const boundaryDenom = (2 * alphaSkin) / (drSweep * drSweep) + (2 * maxH) / (propsSweep.skin.rho * propsSweep.skin.cp * drSweep);
    const dtBoundary = 1.0 / boundaryDenom;
    if (dtBoundary < minDt) minDt = dtBoundary;
    
    const dt = minDt * 0.8;
    const dr2 = drSweep * drSweep;
    const coeff_center = (6.0 * k_half[0] * dt) / (rho[0] * cp[0] * dr2);
    
    const denom = new Float64Array(N_sweep);
    for (let i = 1; i < N_sweep; i++) {
        denom[i] = rho[i] * cp[i] * dr2 * (i * i + 1.0 / 12.0);
    }
    const denomN = rho[N_sweep] * cp[N_sweep] * dr2 * (N_sweep * N_sweep / 2.0 - N_sweep / 4.0 + 1.0 / 24.0);
    
    const r_minus = new Float64Array(N_sweep + 1);
    const r_plus = new Float64Array(N_sweep + 1);
    for (let i = 0; i <= N_sweep; i++) {
        r_minus[i] = i - 0.5;
        r_plus[i] = i + 0.5;
    }
    
    const initT = parseFloat(document.getElementById('input-init-temp').value);
    
    // Helper to run a single simulation
    function simulateSingle(activeSec, postSec, postH, postTemp) {
        const T_local = new Float64Array(N_sweep + 1);
        const theta_local = new Float64Array(N_sweep + 1);
        for (let i = 0; i <= N_sweep; i++) {
            T_local[i] = initT;
        }
        
        const totalSec = activeSec + postSec;
        const steps = Math.ceil(totalSec / dt);
        
        let sim_time = 0.0;
        const next_T = new Float64Array(N_sweep + 1);
        
        for (let step = 0; step < steps; step++) {
            let current_h = 1200.0; // steam convection
            let current_tamb = 100.0; // steam temp
            if (sim_time >= activeSec) {
                current_h = postH;
                current_tamb = postTemp;
            }
            
            // i = 0
            next_T[0] = T_local[0] + coeff_center * (T_local[1] - T_local[0]);
            
            // i = 1 to N-1
            for (let i = 1; i < N_sweep; i++) {
                const Q_plus = k_half[i] * r_plus[i] * r_plus[i] * (T_local[i+1] - T_local[i]);
                const Q_minus = k_half[i-1] * r_minus[i] * r_minus[i] * (T_local[i-1] - T_local[i]);
                next_T[i] = T_local[i] + (dt / denom[i]) * (Q_plus + Q_minus);
            }
            
            // i = N
            const Q_minus_N = k_half[N_sweep-1] * r_minus[N_sweep] * r_minus[N_sweep] * (T_local[N_sweep-1] - T_local[N_sweep]);
            const Q_conv = current_h * N_sweep * N_sweep * drSweep * (current_tamb - T_local[N_sweep]);
            next_T[N_sweep] = T_local[N_sweep] + (dt / denomN) * (Q_minus_N + Q_conv);
            
            // Copy T
            for (let i = 0; i <= N_sweep; i++) {
                T_local[i] = next_T[i];
            }
            
            // Coagulation kinetics
            for (let i = 0; i <= N_sweep; i++) {
                if (isYolk[i]) {
                    const TK = T_local[i] + 273.15;
                    const rate = 0.01 * Math.exp(45000.0 * (1.0 / 341.15 - 1.0 / TK));
                    theta_local[i] = Math.min(1.0, theta_local[i] + (1.0 - theta_local[i]) * rate * dt);
                } else if (isWhite[i]) {
                    const TK = T_local[i] + 273.15;
                    const rate = 0.01 * Math.exp(50000.0 * (1.0 / 335.65 - 1.0 / TK));
                    theta_local[i] = Math.min(1.0, theta_local[i] + (1.0 - theta_local[i]) * rate * dt);
                }
            }
            
            sim_time += dt;
        }
        
        return theta_local[0] * 100.0;
    }
    
    const activeMins = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
    const dataCold = [];
    const dataRoom = [];
    
    for (const m of activeMins) {
        const activeSec = m * 60;
        // Cold water shock: 10 minutes rest at 15°C, h=1000
        const coagCold = simulateSingle(activeSec, 10 * 60, 1000.0, 15.0);
        dataCold.push({ x: m, y: coagCold });
        
        // Room temperature infinite: 25 minutes rest at 20°C, h=15
        const coagRoom = simulateSingle(activeSec, 25 * 60, 15.0, 20.0);
        dataRoom.push({ x: m, y: coagRoom });
    }
    
    return { dataCold, dataRoom };
}

function updateComparisonChart() {
    if (!chartComparison) return;
    const eggWeightG = parseFloat(document.getElementById('input-egg-weight').value);
    const sweep = calculateSteamingComparisonSweep(eggWeightG);
    chartComparison.data.datasets[0].data = sweep.dataCold;
    chartComparison.data.datasets[1].data = sweep.dataRoom;
    chartComparison.update();
}

// Reset state
function resetSimulation() {
    readParameters();
    simTime = 0;
    waterTemp = initialWaterTemp;
    
    // Reset arrays
    for (let i = 0; i <= N; i++) {
        T[i] = initTemp;
        theta[i] = 0.0;
    }
    
    // Clear history
    history.time = [];
    history.tempCenter = [];
    history.tempMiddle = [];
    history.tempSurface = [];
    history.tempAmbient = [];
    history.coagCenter = [];
    history.coagMiddle = [];
    
    updateUIReadouts();
    drawEggCanvas();
    drawCurveEditor(); // Redraw grid with correct time units
    updateCharts(true);
    document.getElementById('val-total-time').innerText = `${totalSimTimeSec / 60} min`;
    
    // Toggle play button to play
    isPlaying = false;
    document.getElementById('btn-play').disabled = false;
    document.getElementById('btn-pause').disabled = true;
    if (animationId) {
        cancelAnimationFrame(animationId);
        animationId = null;
    }
    
    // Update comparison chart dynamically
    updateComparisonChart();
}

// Get node material category
function getNodeMaterial(i) {
    const fraction = i / N;
    if (fraction <= 0.50) return 'yolk';
    if (fraction <= 0.95) return 'white';
    return 'skin';
}

// Get node properties at node i
function getNodeProps(i) {
    const mat = getNodeMaterial(i);
    return props[mat];
}

// Perform small integration step
function runNumericalStep(dt) {
    let nextT = new Float64Array(N + 1);
    
    let currentH = convectionH;
    let currentTamb = getAmbientTemp(simTime);
    
    if (isCarryOverEnabled && simTime >= activeHeatTimeSec) {
        currentH = restConvectionH;
        currentTamb = restAmbientTemp;
    } else if (isPassiveCooling) {
        // Heat capacity of water in the cup
        const M_w = waterVolumeMl / 1000.0; // kg
        const Cp_w = 4184.0; // J/(kg·K)
        
        // Heat flow from water into the egg surface
        const A_egg = 4 * Math.PI * eggRadius * eggRadius;
        const Q_egg = convectionH * A_egg * (waterTemp - T[N]);
        
        // Heat loss from cup to room
        const Q_ambient = vesselInsulationK * (waterTemp - roomTemp);
        
        // Temperature drop
        const dTw = -((Q_egg + Q_ambient) / (M_w * Cp_w)) * dt;
        waterTemp = Math.max(roomTemp, waterTemp + dTw);
        currentTamb = waterTemp;
    }
    
    // 1. Heat Conduction FVM
    // Center point i = 0
    const props0 = getNodeProps(0);
    const props1 = getNodeProps(1);
    const k_half_0 = 2 * props0.k * props1.k / (props0.k + props1.k); // Harmonic mean
    
    nextT[0] = T[0] + (6 * k_half_0 * dt) / (props0.rho * props0.cp * dr * dr) * (T[1] - T[0]);
    
    // Intermediate points i = 1 to N-1
    for (let i = 1; i < N; i++) {
        const propsI = getNodeProps(i);
        const propsPrev = getNodeProps(i - 1);
        const propsNext = getNodeProps(i + 1);
        
        const k_minus = 2 * propsI.k * propsPrev.k / (propsI.k + propsPrev.k);
        const k_plus = 2 * propsI.k * propsNext.k / (propsI.k + propsNext.k);
        
        const r_minus = (i - 0.5);
        const r_plus = (i + 0.5);
        const denom = propsI.rho * propsI.cp * dr * dr * (i * i + 1/12);
        
        const Q_plus = k_plus * r_plus * r_plus * (T[i+1] - T[i]);
        const Q_minus = k_minus * r_minus * r_minus * (T[i-1] - T[i]);
        
        nextT[i] = T[i] + (dt / denom) * (Q_plus + Q_minus);
    }
    
    // Boundary point i = N
    const propsN = getNodeProps(N);
    const propsPrevN = getNodeProps(N - 1);
    const k_minus_N = 2 * propsN.k * propsPrevN.k / (propsN.k + propsPrevN.k);
    
    const r_minus_N = (N - 0.5);
    const denomN = propsN.rho * propsN.cp * dr * dr * (N * N / 2 - N / 4 + 1/24);
    
    const Q_minus_N = k_minus_N * r_minus_N * r_minus_N * (T[N-1] - T[N]);
    const Q_conv = currentH * N * N * dr * (currentTamb - T[N]);
    
    nextT[N] = T[N] + (dt / denomN) * (Q_minus_N + Q_conv);
    
    // Update temperature array
    for (let i = 0; i <= N; i++) {
        T[i] = nextT[i];
    }
    
    // 2. Coagulation Kinetics Integration (Arrhenius kinetics)
    for (let i = 0; i <= N; i++) {
        const mat = getNodeMaterial(i);
        if (mat === 'skin') {
            theta[i] = 0.0; // Skin/Shell doesn't coagulate
            continue;
        }
        
        const TKelvin = T[i] + 273.15;
        let rate = 0;
        
        if (mat === 'white') {
            // Reference temp = 62.5°C = 335.65 K, Ea/R = 50,000 K
            rate = 0.01 * Math.exp(50000 * (1 / 335.65 - 1 / TKelvin));
        } else if (mat === 'yolk') {
            // Reference temp = 68.0°C = 341.15 K, Ea/R = 45,000 K
            rate = 0.01 * Math.exp(45000 * (1 / 341.15 - 1 / TKelvin));
        }
        
        // Denaturation rate is proportional to raw fraction (1 - theta)
        const dTheta = (1.0 - theta[i]) * rate * dt;
        theta[i] = Math.min(1.0, theta[i] + dTheta);
    }
    
    simTime += dt;
}

// Compute stable dt based on stability analysis
function calculateStableDt() {
    let minDt = 0.05; // default cap
    
    // check center stability limit
    for (let i = 0; i <= N; i++) {
        const pr = getNodeProps(i);
        const alpha = pr.k / (pr.rho * pr.cp);
        const dtCenter = (dr * dr) / (6 * alpha);
        if (dtCenter < minDt) minDt = dtCenter;
    }
    
    // check boundary stability limit
    const propsN = getNodeProps(N);
    const alphaN = propsN.k / (propsN.rho * propsN.cp);
    const boundaryDenom = (2 * alphaN) / (dr * dr) + (2 * convectionH) / (propsN.rho * propsN.cp * dr);
    const dtBoundary = 1 / boundaryDenom;
    
    if (dtBoundary < minDt) minDt = dtBoundary;
    
    // Use 80% safety margin
    return minDt * 0.8;
}


// --- Visualizations and Rendering ---

const eggCanvas = document.getElementById('egg-canvas');
const eggCtx = eggCanvas.getContext('2d');

// Color palettes for heat map
function getHeatColor(temp) {
    // Maps [0, 100°C] or more to blue-yellow-red scale
    const minT = initTemp;
    const maxT = Math.max(100.0, getAmbientTemp(simTime));
    const tFrac = Math.max(0, Math.min(1.0, (temp - minT) / (maxT - minT)));
    
    let r, g, b;
    if (tFrac < 0.25) {
        // Cyan to Blue
        const f = tFrac / 0.25;
        r = 0;
        g = Math.round(210 * (1 - f) + 102 * f);
        b = 255;
    } else if (tFrac < 0.5) {
        // Blue to Yellow
        const f = (tFrac - 0.25) / 0.25;
        r = Math.round(255 * f);
        g = Math.round(102 * (1 - f) + 234 * f);
        b = Math.round(255 * (1 - f) + 0 * f);
    } else if (tFrac < 0.75) {
        // Yellow to Orange
        const f = (tFrac - 0.5) / 0.25;
        r = 255;
        g = Math.round(234 * (1 - f) + 128 * f);
        b = 0;
    } else {
        // Orange to Red
        const f = (tFrac - 0.75) / 0.25;
        r = 255;
        g = Math.round(128 * (1 - f) + 56 * f);
        b = Math.round(56 * f);
    }
    return `rgb(${r}, ${g}, ${b})`;
}

// Color palettes for coagulation view
function getCoagColor(i, state) {
    const mat = getNodeMaterial(i);
    if (mat === 'yolk') {
        // Raw: translucent vibrant yellow-orange. Cooked: opaque pale yellow-orange.
        const rRaw = 255, gRaw = 200, bRaw = 0, aRaw = 0.95;
        const rCook = 245, gCook = 150, bCook = 10, aCook = 1.0;
        
        const r = Math.round(rRaw + state * (rCook - rRaw));
        const g = Math.round(gRaw + state * (gCook - gRaw));
        const b = Math.round(bRaw + state * (bCook - bRaw));
        const a = aRaw + state * (aCook - aRaw);
        return `rgba(${r}, ${g}, ${b}, ${a})`;
    } else if (mat === 'white') {
        // Raw: clear watery yellow. Cooked: solid pure white.
        const rRaw = 255, gRaw = 255, bRaw = 240, aRaw = 0.15;
        const rCook = 248, gCook = 250, bCook = 252, aCook = 1.0;
        
        const r = Math.round(rRaw + state * (rCook - rRaw));
        const g = Math.round(gRaw + state * (gCook - gRaw));
        const b = Math.round(bRaw + state * (bCook - bRaw));
        const a = aRaw + state * (aCook - aRaw);
        return `rgba(${r}, ${g}, ${b}, ${a})`;
    } else {
        // Skin/Shell
        return '#f5ebe0';
    }
}

// Draw egg cross-section canvas
function drawEggCanvas() {
    const cx = eggCanvas.width / 2;
    const cy = eggCanvas.height / 2;
    const maxPixelRadius = 180; // Scale maximum radius to 180 pixels
    
    eggCtx.clearRect(0, 0, eggCanvas.width, eggCanvas.height);
    
    // Draw background outer ring (water or air representation)
    eggCtx.fillStyle = 'rgba(28, 37, 61, 0.4)';
    eggCtx.beginPath();
    eggCtx.arc(cx, cy, maxPixelRadius + 15, 0, Math.PI * 2);
    eggCtx.fill();
    
    // Draw the 1D shell segments concentrically from outside in (to overlay nicely)
    // We reverse loop so that smaller cells are drawn on top.
    for (let i = N; i >= 0; i--) {
        const radFrac = i / N;
        const pixelRadius = radFrac * maxPixelRadius;
        
        eggCtx.beginPath();
        // Eggs are slightly elliptical, so we can draw an oval!
        // We stretch vertical radius slightly to make it egg-shaped.
        eggCtx.ellipse(cx, cy, pixelRadius, pixelRadius * 1.25, 0, 0, Math.PI * 2);
        
        if (currentView === 'temp') {
            eggCtx.fillStyle = getHeatColor(T[i]);
        } else {
            eggCtx.fillStyle = getCoagColor(i, theta[i]);
        }
        eggCtx.fill();
    }
    
    // Draw shell outer line decoration
    eggCtx.beginPath();
    eggCtx.ellipse(cx, cy, maxPixelRadius, maxPixelRadius * 1.25, 0, 0, Math.PI * 2);
    eggCtx.strokeStyle = '#273554';
    eggCtx.lineWidth = 3;
    eggCtx.stroke();
}

// Tooltip movement handler on egg canvas
eggCanvas.addEventListener('mousemove', (e) => {
    const rect = eggCanvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    
    // Calculate elliptical radius fraction
    // x²/a² + y²/b² = rFrac²
    const a = (180 / 400) * rect.width;       // semi-major horizontal
    const b = (180 * 1.25 / 400) * rect.height; // semi-major vertical
    const dx = mx - cx;
    const dy = my - cy;
    
    const rFrac = Math.sqrt((dx*dx)/(a*a) + (dy*dy)/(b*b));
    
    const tooltip = document.getElementById('egg-tooltip');
    if (rFrac <= 1.0) {
        // Inside egg
        tooltip.classList.remove('hidden');
        tooltip.style.left = `${mx + 15}px`;
        tooltip.style.top = `${my + 15}px`;
        
        // Find node index
        const nodeIdx = Math.min(N, Math.max(0, Math.floor(rFrac * N)));
        const physicalR = (rFrac * eggRadius * 100).toFixed(2); // cm
        const mat = getNodeMaterial(nodeIdx);
        let layerName = "Unknown";
        if (mat === 'yolk') layerName = "Yolk (Center)";
        else if (mat === 'white') layerName = "Albumen (White)";
        else if (mat === 'skin') layerName = "Shell Membrane";
        
        document.getElementById('tt-layer').innerText = layerName;
        document.getElementById('tt-radius').innerText = physicalR;
        document.getElementById('tt-temp').innerText = T[nodeIdx].toFixed(1);
        document.getElementById('tt-coag').innerText = (theta[nodeIdx] * 100).toFixed(1);
    } else {
        tooltip.classList.add('hidden');
    }
});

eggCanvas.addEventListener('mouseleave', () => {
    document.getElementById('egg-tooltip').classList.add('hidden');
});


// --- Assessment and Commentary ---

function updateUIReadouts() {
    // Format Sim Time (MM:SS.hh)
    const minutes = Math.floor(simTime / 60);
    const seconds = Math.floor(simTime % 60);
    const hundredths = Math.floor((simTime % 1) * 100);
    
    const pad = (num) => String(num).padStart(2, '0');
    document.getElementById('sim-time').innerText = `${pad(minutes)}:${pad(seconds)}.${pad(hundredths)}`;
    
    // Update total duration readout
    const totalMinutes = Math.floor(totalSimTimeSec / 60);
    const totalSeconds = Math.floor(totalSimTimeSec % 60);
    document.getElementById('total-sim-time').innerText = `${pad(totalMinutes)}:${pad(totalSeconds)}`;
    
    // Ambient Temp
    document.getElementById('ambient-temp').innerText = getAmbientTemp(simTime).toFixed(1);
    
    // Egg state values
    const yolkCoag = theta[0] * 100;
    const whiteCoag = theta[Math.floor(N * 0.7)] * 100; // Sample white middle
    
    document.getElementById('status-yolk').innerText = getCoagDescription('yolk', yolkCoag);
    document.getElementById('status-white').innerText = getCoagDescription('white', whiteCoag);
    
    document.getElementById('bar-yolk').style.width = `${yolkCoag}%`;
    document.getElementById('bar-white').style.width = `${whiteCoag}%`;
    
    // Chef Commentary
    document.getElementById('commentary-text').innerText = getChefCommentary(yolkCoag, whiteCoag);
}

function getCoagDescription(part, percent) {
    if (percent < 2) return `Raw Liquid (${percent.toFixed(1)}%)`;
    if (percent < 30) return `Slightly Thickened (${percent.toFixed(1)}%)`;
    if (percent < 70) return `Soft Custard/Gel (${percent.toFixed(1)}%)`;
    if (percent < 98) return `Firm Set (${percent.toFixed(1)}%)`;
    return `Hard Cooked (${percent.toFixed(1)}%)`;
}

function getChefCommentary(yolk, white) {
    if (simTime === 0) return "Egg is currently cold and raw. Press Play to start heating.";
    
    const hVal = parseFloat(document.getElementById('input-h').value);
    const Tamb = getAmbientTemp(simTime);
    
    if (isCarryOverEnabled && simTime >= activeHeatTimeSec) {
        const stage = (simTime - activeHeatTimeSec) / 60;
        if (white >= 95 && yolk >= 15 && yolk < 60) {
            return `Carry-over cooking at ${stage.toFixed(1)}m rest. Perfect! The center yolk reached its custard/jammy phase solely from stored heat.`;
        }
        if (white >= 95 && yolk >= 95) {
            return `Carry-over hard-boiled egg at ${stage.toFixed(1)}m rest. The stored heat was sufficient to fully set the yolk.`;
        }
        if (hVal === 1000 && restConvectionH === 1000 && restAmbientTemp === 0) {
            return `Ice shock bath actively halting cooking! Cold shock stops carry-over heat immediately.`;
        }
        return `Carry-over rest phase: removed from heat. Resting in stagnant air. Heat continues diffusing inward.`;
    }
    
    if (isPassiveCooling) {
        if (white >= 95 && yolk >= 95) {
            return `Passive bath hard-boiled egg! The water stayed warm enough long enough to fully cook the yolk.`;
        }
        if (white >= 95 && yolk >= 15 && yolk < 60) {
            return `Perfect passive-bath jammy egg! The water cooled down to ${Tamb.toFixed(0)}°C, halting the cook at the ideal stage.`;
        }
        if (white >= 95 && yolk < 10) {
            return `Passive-bath soft egg. The white is set, but the water temperature dropped before the yolk could cook.`;
        }
        if (Tamb < 60 && white < 50) {
            return `Failed cook: The water cooled down too fast (currently ${Tamb.toFixed(0)}°C) before the egg could coagulate. Try increasing water volume or using a thermos!`;
        }
        return `Passive cooling bath: water temp is now ${Tamb.toFixed(1)}°C and declining. Heat is equilibrating between the water and the egg.`;
    }
    
    if (white < 5 && yolk === 0) {
        if (hVal < 50) return "Baking in oven: heat transfers slowly through the dry air. White is slowly warming up.";
        return "Boiling/Water bath: heat is conducting rapidly into the outer white. Center remains cold.";
    }
    
    if (white >= 95 && yolk < 10) {
        return "Perfect soft-boiled status! The albumen (white) is fully firm, but the yolk is warm, rich and completely liquid.";
    }
    
    if (white >= 95 && yolk >= 10 && yolk < 60) {
        return "Ramen egg texture! The white is set, and the yolk is a rich, jammy custard. Excellent mouthfeel.";
    }
    
    if (white >= 95 && yolk >= 60 && yolk < 95) {
        return "Classic hard-boiled egg. The yolk is solid and cooked, but still retains a moist orange-yellow core.";
    }
    
    if (white >= 95 && yolk >= 95) {
        if (simTime > 12 * 60) {
            return "Overcooked! The yolk is fully solid and powdery. Prolonged cooking will form gray-green iron sulfide at the yolk boundary.";
        }
        return "Fully hard-boiled. Both white and yolk are fully set and firm.";
    }
    
    if (white >= 30 && white < 90 && yolk < 5) {
        return "The white is coagulating into a soft gel. The yolk is warming but still completely runny.";
    }
    
    if (Tamb < 64 && white >= 30) {
        return "Sous-vide cooking at low temp: proteins denature slowly, yielding a uniform custard-like texture throughout.";
    }
    
    return "Egg proteins are denaturing and cross-linking as thermal energy diffuses toward the center.";
}


// --- Chart.js Setup and Updating ---

function initCharts() {
    const fontConfig = {
        family: 'Outfit',
        size: 11,
        color: '#94a3b8'
    };

    // Chart 1: Temperature History
    const ctxTemp = document.getElementById('chart-temp-history').getContext('2d');
    chartTemp = new Chart(ctxTemp, {
        type: 'line',
        data: {
            labels: [],
            datasets: [
                { label: 'Yolk Center', data: [], borderColor: '#ffae00', borderWidth: 2, fill: false, pointRadius: 0 },
                { label: 'White Mid', data: [], borderColor: '#e2e8f0', borderWidth: 2, fill: false, pointRadius: 0 },
                { label: 'Shell Surf', data: [], borderColor: '#00d2ff', borderWidth: 2, fill: false, pointRadius: 0 },
                { label: 'Ambient', data: [], borderColor: '#ff3838', borderDash: [4, 4], borderWidth: 1.5, fill: false, pointRadius: 0 }
            ]
        },
        options: {
            responsive: true,
            animation: false,
            scales: {
                x: {
                    type: 'linear',
                    title: { display: true, text: 'Time (minutes)', color: '#94a3b8' },
                    ticks: { color: '#94a3b8' },
                    grid: { color: 'rgba(39, 53, 84, 0.2)' }
                },
                y: {
                    title: { display: true, text: 'Temperature (°C)', color: '#94a3b8' },
                    ticks: { color: '#94a3b8' },
                    grid: { color: 'rgba(39, 53, 84, 0.2)' },
                    min: 0,
                    max: 200
                }
            },
            plugins: {
                legend: { labels: { color: '#f1f5f9', font: { family: 'Outfit' } } }
            }
        }
    });

    // Chart 2: Coagulation History
    const ctxCoag = document.getElementById('chart-coag-history').getContext('2d');
    chartCoag = new Chart(ctxCoag, {
        type: 'line',
        data: {
            labels: [],
            datasets: [
                { label: 'Yolk Center', data: [], borderColor: '#ff8008', borderWidth: 2, fill: false, pointRadius: 0 },
                { label: 'White Mid', data: [], borderColor: '#cbd5e1', borderWidth: 2, fill: false, pointRadius: 0 }
            ]
        },
        options: {
            responsive: true,
            animation: false,
            scales: {
                x: {
                    type: 'linear',
                    title: { display: true, text: 'Time (minutes)', color: '#94a3b8' },
                    ticks: { color: '#94a3b8' },
                    grid: { color: 'rgba(39, 53, 84, 0.2)' }
                },
                y: {
                    title: { display: true, text: 'Coagulation (%)', color: '#94a3b8' },
                    ticks: { color: '#94a3b8' },
                    grid: { color: 'rgba(39, 53, 84, 0.2)' },
                    min: 0,
                    max: 100
                }
            },
            plugins: {
                legend: { labels: { color: '#f1f5f9', font: { family: 'Outfit' } } }
            }
        }
    });

    // Chart 3: Spatial Profile
    const ctxSpatial = document.getElementById('chart-spatial-profile').getContext('2d');
    
    // Prepare initial radial positions in cm
    const radiiCm = Array.from({length: N + 1}, (_, i) => (i / N) * eggRadius * 100);
    
    chartSpatial = new Chart(ctxSpatial, {
        type: 'line',
        data: {
            labels: radiiCm,
            datasets: [
                {
                    label: 'Temperature (°C)',
                    data: [],
                    borderColor: '#ff7b00',
                    borderWidth: 2.5,
                    yAxisID: 'yTemp',
                    fill: false,
                    pointRadius: 0
                },
                {
                    label: 'Coagulation (%)',
                    data: [],
                    borderColor: '#00d2ff',
                    borderWidth: 2,
                    yAxisID: 'yCoag',
                    fill: false,
                    pointRadius: 0
                }
            ]
        },
        options: {
            responsive: true,
            animation: false,
            scales: {
                x: {
                    title: { display: true, text: 'Radius from Center (cm)', color: '#94a3b8' },
                    ticks: {
                        color: '#94a3b8',
                        callback: function(value, index, values) {
                            return (index / N * eggRadius * 100).toFixed(1);
                        }
                    },
                    grid: { color: 'rgba(39, 53, 84, 0.2)' }
                },
                yTemp: {
                    type: 'linear',
                    position: 'left',
                    title: { display: true, text: 'Temperature (°C)', color: '#ff7b00' },
                    ticks: { color: '#ff7b00' },
                    grid: { color: 'rgba(39, 53, 84, 0.2)' },
                    min: 0,
                    max: 150
                },
                yCoag: {
                    type: 'linear',
                    position: 'right',
                    title: { display: true, text: 'Coagulation (%)', color: '#00d2ff' },
                    ticks: { color: '#00d2ff' },
                    grid: { drawOnChartArea: false }, // avoid grid overlay
                    min: 0,
                    max: 100
                }
            },
            plugins: {
                legend: { labels: { color: '#f1f5f9', font: { family: 'Outfit' } } }
            }
        }
    });

    // Chart 4: Steaming Comparison
    const ctxComp = document.getElementById('chart-steaming-comparison').getContext('2d');
    chartComparison = new Chart(ctxComp, {
        type: 'line',
        data: {
            datasets: [
                {
                    label: 'Steaming + Cold Shock (Ice/Water Halt)',
                    data: [],
                    borderColor: '#00d2ff',
                    borderWidth: 2.5,
                    fill: false,
                    pointRadius: 3,
                    pointHoverRadius: 5
                },
                {
                    label: 'Steaming + Room Temp Rest (Infinite/Full Cook)',
                    data: [],
                    borderColor: '#ff7b00',
                    borderWidth: 2.5,
                    fill: false,
                    pointRadius: 3,
                    pointHoverRadius: 5
                }
            ]
        },
        options: {
            responsive: true,
            scales: {
                x: {
                    type: 'linear',
                    title: { display: true, text: 'Steaming Duration (minutes)', color: '#94a3b8' },
                    ticks: { color: '#94a3b8', stepSize: 1 },
                    grid: { color: 'rgba(39, 53, 84, 0.2)' }
                },
                y: {
                    title: { display: true, text: 'Yolk Coagulation (%)', color: '#94a3b8' },
                    ticks: { color: '#94a3b8' },
                    grid: { color: 'rgba(39, 53, 84, 0.2)' },
                    min: 0,
                    max: 100
                }
            },
            plugins: {
                legend: { labels: { color: '#f1f5f9', font: { family: 'Outfit', size: 10 } } }
            }
        }
    });
}

function updateCharts(forceReset = false) {
    if (forceReset) {
        chartTemp.data.datasets.forEach(d => d.data = []);
        chartTemp.data.labels = [];
        chartTemp.update();
        
        chartCoag.data.datasets.forEach(d => d.data = []);
        chartCoag.data.labels = [];
        chartCoag.update();
        
        // Spatial chart reset
        chartSpatial.data.labels = Array.from({length: N + 1}, (_, i) => (i / N) * eggRadius * 100);
        chartSpatial.data.datasets[0].data = Array.from(T);
        chartSpatial.data.datasets[1].data = Array.from(theta).map(v => v * 100);
        chartSpatial.update();
        return;
    }
    
    // Add current history entry
    const tMin = simTime / 60;
    
    // Batch data points to avoid chart overloading
    const lastT = history.time[history.time.length - 1];
    if (lastT === undefined || (tMin - lastT) >= 0.1 || simTime >= totalSimTimeSec) { // every 6 seconds of sim time
        history.time.push(tMin);
        history.tempCenter.push({ x: tMin, y: T[0] });
        history.tempMiddle.push({ x: tMin, y: T[Math.floor(N * 0.7)] });
        history.tempSurface.push({ x: tMin, y: T[N] });
        let effAmbient = getAmbientTemp(simTime);
        if (isCarryOverEnabled && simTime >= activeHeatTimeSec) {
            effAmbient = restAmbientTemp;
        }
        history.tempAmbient.push({ x: tMin, y: effAmbient });
        
        history.coagCenter.push({ x: tMin, y: theta[0] * 100 });
        history.coagMiddle.push({ x: tMin, y: theta[Math.floor(N * 0.7)] * 100 });
        
        // Update Chart 1
        chartTemp.data.datasets[0].data = history.tempCenter;
        chartTemp.data.datasets[1].data = history.tempMiddle;
        chartTemp.data.datasets[2].data = history.tempSurface;
        chartTemp.data.datasets[3].data = history.tempAmbient;
        
        // Adjust Temp Y scale dynamically if needed
        const maxAmb = Math.max(...curvePoints.map(p => p.y * 250));
        chartTemp.options.scales.y.max = Math.max(120, Math.ceil(maxAmb / 20) * 20);
        chartTemp.update();
        
        // Update Chart 2
        chartCoag.data.datasets[0].data = history.coagCenter;
        chartCoag.data.datasets[1].data = history.coagMiddle;
        chartCoag.update();
    }
    
    // Update Spatial Profile (always update on screen refresh)
    chartSpatial.data.datasets[0].data = Array.from(T);
    chartSpatial.data.datasets[1].data = Array.from(theta).map(v => v * 100);
    chartSpatial.options.scales.yTemp.max = Math.max(120, Math.ceil(getAmbientTemp(simTime) / 20) * 20);
    chartSpatial.update();
}


// --- Main Simulation Loop ---

function simLoop() {
    if (!isPlaying) return;
    
    // Read current speed limit
    simSpeed = parseInt(document.getElementById('speed-select').value);
    
    // Calculate stable time step size
    const dt = calculateStableDt();
    
    // We execute `simSpeed` steps per frame
    // Since 1 frame is ~0.016s real time, running `simSpeed` steps means
    // simulation advances by `simSpeed * dt` per frame.
    // If simSpeed = 20, dt = 0.05, that is 1.0 second per frame (60x speed).
    // Let's loop to advance time
    const targetSimTimeAdvance = simSpeed * 0.016; // baseline advance
    let elapsed = 0;
    
    while (elapsed < targetSimTimeAdvance) {
        if (simTime >= totalSimTimeSec) {
            isPlaying = false;
            document.getElementById('btn-play').disabled = false;
            document.getElementById('btn-pause').disabled = true;
            break;
        }
        runNumericalStep(dt);
        elapsed += dt;
    }
    
    // Update visuals & readouts
    updateUIReadouts();
    drawEggCanvas();
    updateCharts();
    
    if (isPlaying) {
        animationId = requestAnimationFrame(simLoop);
    }
}


// --- Presets and UI Hookups ---

const presets = {
    'soft-boiled': {
        h: 1000,
        initTemp: 5,
        weight: 60,
        points: [
            { x: 0.0, y: 100 / 250 },
            { x: 1.0, y: 100 / 250 }
        ]
    },
    'hard-boiled': {
        h: 1000,
        initTemp: 5,
        weight: 60,
        points: [
            { x: 0.0, y: 100 / 250 },
            { x: 1.0, y: 100 / 250 }
        ]
    },
    'sous-vide': {
        h: 1000,
        initTemp: 5,
        weight: 60,
        points: [
            { x: 0.0, y: 63.5 / 250 },
            { x: 1.0, y: 63.5 / 250 }
        ]
    },
    'oven-baking': {
        h: 15,
        initTemp: 18,
        weight: 60,
        points: [
            { x: 0.0, y: 180 / 250 },
            { x: 1.0, y: 180 / 250 }
        ]
    },
    'thermal-shock': {
        h: 20,
        initTemp: 5,
        weight: 60,
        points: [
            { x: 0.0, y: 20 / 250 },
            { x: 0.2, y: 200 / 250 },
            { x: 0.6, y: 200 / 250 },
            { x: 1.0, y: 50 / 250 }
        ]
    }
};

function loadPreset(name) {
    const configPanel = document.getElementById('passive-cooling-config');
    const curveContainer = document.querySelector('.curve-editor-container');
    const hGroup = document.getElementById('input-h').closest('.form-group');
    const carryoverToggle = document.getElementById('carryover-toggle-group');
    const carryoverConfig = document.getElementById('carryover-config');
    
    if (name === 'passive-cooling') {
        configPanel.style.display = 'flex';
        curveContainer.style.opacity = '0.35';
        curveContainer.style.pointerEvents = 'none';
        hGroup.style.opacity = '0.35';
        hGroup.style.pointerEvents = 'none';
        document.getElementById('val-max-temp').innerText = 'N/A (Dynamic)';
        
        carryoverToggle.style.display = 'none';
        carryoverConfig.style.display = 'none';
        document.getElementById('check-carryover').checked = false;
    } else {
        configPanel.style.display = 'none';
        curveContainer.style.opacity = '1.0';
        curveContainer.style.pointerEvents = 'auto';
        hGroup.style.opacity = '1.0';
        hGroup.style.pointerEvents = 'auto';
        
        carryoverToggle.style.display = 'flex';
        if (document.getElementById('check-carryover').checked) {
            carryoverConfig.style.display = 'flex';
        }
    }

    if (name === 'custom') return;
    if (name === 'passive-cooling') {
        document.getElementById('input-h').value = 1000;
        document.getElementById('val-h').innerText = '1000 W/m²·K';
        resetSimulation();
        return;
    }
    
    const pr = presets[name];
    if (!pr) return;
    
    document.getElementById('input-h').value = pr.h;
    document.getElementById('val-h').innerText = `${pr.h} W/m²·K`;
    
    document.getElementById('input-egg-weight').value = pr.weight;
    document.getElementById('input-init-temp').value = pr.initTemp;
    
    curvePoints = JSON.parse(JSON.stringify(pr.points)); // Deep copy
    
    drawCurveEditor();
    updateCurveStats();
    resetSimulation();
}

function setConvection(h, label) {
    document.getElementById('input-h').value = h;
    document.getElementById('val-h').innerText = `${h} W/m²·K`;
    document.getElementById('preset-select').value = 'custom';
    readParameters();
    resetSimulation();
}

// Event Listeners Setup
document.getElementById('preset-select').addEventListener('change', (e) => {
    loadPreset(e.target.value);
});

document.getElementById('input-h').addEventListener('input', (e) => {
    document.getElementById('val-h').innerText = `${e.target.value} W/m²·K`;
    document.getElementById('preset-select').value = 'custom';
    readParameters();
});

document.getElementById('input-egg-weight').addEventListener('change', () => {
    document.getElementById('preset-select').value = 'custom';
    resetSimulation();
});

document.getElementById('input-init-temp').addEventListener('change', () => {
    document.getElementById('preset-select').value = 'custom';
    resetSimulation();
});

// View Toggles (Temp vs Coagulation)
document.getElementById('btn-toggle-temp').addEventListener('click', () => {
    currentView = 'temp';
    document.getElementById('btn-toggle-temp').classList.add('active');
    document.getElementById('btn-toggle-coag').classList.remove('active');
    document.getElementById('legend-temp').classList.remove('hidden');
    document.getElementById('legend-coag').classList.add('hidden');
    drawEggCanvas();
});

document.getElementById('btn-toggle-coag').addEventListener('click', () => {
    currentView = 'coag';
    document.getElementById('btn-toggle-temp').classList.remove('active');
    document.getElementById('btn-toggle-coag').classList.add('active');
    document.getElementById('legend-temp').classList.add('hidden');
    document.getElementById('legend-coag').classList.remove('hidden');
    drawEggCanvas();
});

// Play / Pause / Reset Buttons
document.getElementById('btn-play').addEventListener('click', () => {
    if (isPlaying) return;
    readParameters();
    isPlaying = true;
    document.getElementById('btn-play').disabled = true;
    document.getElementById('btn-pause').disabled = false;
    simLoop();
});

document.getElementById('btn-pause').addEventListener('click', () => {
    if (!isPlaying) return;
    isPlaying = false;
    document.getElementById('btn-play').disabled = false;
    document.getElementById('btn-pause').disabled = true;
    if (animationId) {
        cancelAnimationFrame(animationId);
        animationId = null;
    }
});

document.getElementById('btn-reset').addEventListener('click', () => {
    resetSimulation();
});

// Sync Advanced properties edits immediately
const advancedInputs = [
    'input-k-yolk', 'input-cp-yolk', 'input-rho-yolk',
    'input-k-white', 'input-cp-white', 'input-rho-white',
    'input-k-skin', 'input-cp-skin', 'input-rho-skin'
];
advancedInputs.forEach(id => {
    document.getElementById(id).addEventListener('change', () => {
        readParameters();
        resetSimulation();
    });
});

// Passive Cooling inputs sync
const passiveInputs = ['input-water-vol', 'input-water-temp', 'input-room-temp', 'select-insulation'];
passiveInputs.forEach(id => {
    document.getElementById(id).addEventListener('change', () => {
        readParameters();
        resetSimulation();
    });
});

// Total time input listener
document.getElementById('input-total-time').addEventListener('change', () => {
    readParameters();
    resetSimulation();
});

// Carry-over inputs sync
document.getElementById('check-carryover').addEventListener('change', (e) => {
    const carryoverConfig = document.getElementById('carryover-config');
    if (e.target.checked) {
        carryoverConfig.style.display = 'flex';
    } else {
        carryoverConfig.style.display = 'none';
    }
    readParameters();
    resetSimulation();
});

const carryoverInputs = ['input-heat-time', 'select-rest-medium'];
carryoverInputs.forEach(id => {
    document.getElementById(id).addEventListener('change', () => {
        readParameters();
        resetSimulation();
    });
});

// App Initialization
window.addEventListener('DOMContentLoaded', () => {
    initCurveEditor();
    initCharts();
    loadPreset('soft-boiled'); // default load
});
