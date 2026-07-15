# OVO-SIM: Thermodynamic Egg Baking & Coagulation Simulator

![OVO-SIM Dashboard Mockup](ovo_sim_dashboard.jpg)

OVO-SIM is a high-fidelity interactive physical simulator that models heat transfer and protein coagulation (denaturation) inside a poultry egg. It solves the underlying heat equations in real-time, allowing users to apply custom ambient temperature profiles, timings, and medium convective rates (such as oven baking, steam, boiling, or sous-vide water baths) to analyze cooking results.

## Features

1. **Multi-layer Numerical Solver**:
   - Models the egg as three concentric regions: **Yolk** (inner 50% radius), **Albumen/White** (50% to 95% radius), and **Skin/Shell** (95% to 100% radius).
   - Dynamically calculates the egg's physical radius from a user-specified **Egg Weight (g)** based on the weighted average density of its constituent layers.
   - Solves the 1D Spherical Heat Conduction Equation using the **Finite Volume Method (FVM)**:
     $$\rho C_p \frac{\partial T}{\partial t} = \frac{1}{r^2} \frac{\partial}{\partial r} \left( k r^2 \frac{\partial T}{\partial r} \right)$$
   - Uses conservative discretization to seamlessly handle sharp material property boundaries and convective surface resistance.
   - Dynamically calculates the stability limit (CFL condition) to guarantee stability under arbitrary convection coefficients ($h$).
   - Calibrated the convection coefficient for steam to $h_{\text{steam}} = 1200 \text{ W/m}^2\cdot\text{K}$ to model the latent heat release of condensing saturated steam.

2. **Arrhenius Denaturation Kinetics**:
   - Protein denaturation is integrated at each grid node using Arrhenius kinetics:
     $$\frac{d\theta}{dt} = (1 - \theta) \cdot k_{ref} \cdot \exp\left( \frac{E_a}{R_g} \left( \frac{1}{T_{ref}} - \frac{1}{T} \right) \right)$$
   - Egg whites start coagulation at ~60°C - 65°C ($E_a/R_g \approx 50,000$ K).
   - Egg yolks coagulate at ~65°C - 70°C ($E_a/R_g \approx 45,000$ K).

3. **Interactive Temperature Profile Editor**:
   - Users can drag, add, and remove control points on an interactive coordinate plane to design arbitrary temperature curves (e.g., thermal shock cycles, linear heating, or cooling baths).

4. **Dynamic Passive Water Bath Mode**:
   - Models the cooling bath of hot water without active heating (pour-over boiling water method). Integrates the cooling curve of the water based on convective thermal transfer to the egg and heat loss to the room, depending on the glass volume, insulation, and initial water temperature.

5. **Real-time Analytics & Interactive Egg Cross-Section**:
   - Canvas-based egg visualization toggles between temperature heat maps and physical coagulation state (e.g. solid white and yolk vs raw liquid).
   - Mouse hovering displays local depth, temperature, and coagulation progress in real-time.
   - Dynamic charts powered by Chart.js show temperature/coagulation histories, a live spatial cross-section profile, and a **dynamic X-Y steaming comparison sweep** comparing the final yolk set under Cold Water Shock vs. Room Temp resting.

## Quick Start

To run the simulator, you can serve these files using any static HTTP server.

### Option 1: Python (Recommended)
Run the following command in this directory:
```bash
python3 -m http.server 8000
```
Then open your browser and navigate to `http://localhost:8000`.

### Option 2: Node.js (npx)
Run the following command:
```bash
npx serve
```
Then open your browser and navigate to the address shown.

### Option 3: Direct File Open
You can also open the `index.html` file directly in any modern browser by double-clicking it. Note that some browsers might block external CDN resources (like Chart.js) or local storage scripts if run directly from the `file://` protocol, so a local server is recommended.

## Files

- [index.html](file:///home/ali/Documents/Egg/index.html) - Main layout and dashboard structure
- [styles.css](file:///home/ali/Documents/Egg/styles.css) - Vanilla CSS stylesheet (dark mode dashboard)
- [simulation.js](file:///home/ali/Documents/Egg/simulation.js) - Physics engine and interactive canvas script
