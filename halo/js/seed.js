// HALO demo seed data. Made-up dates, Nov 2026 to Sep 2027.
// WBS from HALO_component_list_v0.1 (component-wise, Siegel ch 6). 1.8 is a proposed
// cross-cutting integration & test element so the "completeness rule" holds.
import { computeSchedule, rollupPublic, snapshotTimes, planInputs } from './model.js';

const WBS_TEXT = `
1|HALO vehicle
1.1|Structures
1.1.1|Airframe / superstructure
1.1.1.1|Aluminum framing rails x4
1.1.1.2|Fuel truss x4
1.1.1.3|Oxidizer truss x4
1.1.1.4|L-brackets x16
1.1.1.5|Bolts, locknuts, hex screws
1.1.2|Structural plates & decks
1.1.2.1|RCS top plate assembly
1.1.2.2|RCS base plate assembly
1.1.2.3|Thrust / TVC base plate
1.1.2.4|Spacers, Grade 8 screws, locknuts
1.1.3|Electronics enclosures & mounts
1.1.3.1|Avionics enclosure
1.1.3.2|Component mounts
1.1.4|Landing legs
1.1.4.1|Struts
1.1.4.2|Damping / shock absorbers
1.1.4.3|Leg mounts & hinges
1.1.4.4|Foot pads
1.2|Propellant tanks
1.2.1|Fuel tank
1.2.1.1|Fuel tank shell, 6061 Al
1.2.1.2|Top fuel bulkhead subassy
1.2.1.3|Bottom fuel bulkhead subassy
1.2.1.4|Bulkhead fasteners x48
1.2.1.5|Fuel insulating sleeve
1.2.2|Oxidizer tank (N2O)
1.2.2.1|Ox tank shell, 6061 Al
1.2.2.2|Top ox bulkhead subassy
1.2.2.3|Bottom ox bulkhead subassy
1.2.2.4|Bulkhead fasteners x48
1.2.2.5|Ox insulating sleeve
1.2.3|Tank pistons
1.2.3.1|Piston + seals
1.2.4|Tank mounts
1.2.4.1|Tank-to-truss mounts / rings
1.3|Fluid systems
1.3.1|Pressurant system (N2)
1.3.1.1|COPVs x3 (4500 psi MEOP)
1.3.1.2|N2 high-pressure line
1.3.1.3|Pressure regulator
1.3.1.4|LP accumulator
1.3.1.5|Solenoid valves
1.3.1.6|HP vent solenoid
1.3.1.7|Check valves, filter, fittings
1.3.1.8|Relief / KPF fittings
1.3.1.9|Pressure transmitter
1.3.1.10|HP fill quick disconnect
1.3.2|Fuel feed, vent & drain
1.3.2.1|Fuel top main
1.3.2.2|Fuel top vent
1.3.2.3|Fuel drain
1.3.2.4|Fuel fill QD
1.3.2.5|Fuel feed line to engine
1.3.2.6|Line insulation
1.3.3|Oxidizer feed, vent & drain
1.3.3.1|Ox top main
1.3.3.2|Ox top vent
1.3.3.3|Ox drain
1.3.3.4|N2O fill QD
1.3.3.5|Ox feed line to engine
1.4|Propulsion (engine)
1.4.1|Injector
1.4.1.1|Pintle
1.4.1.2|Film-cooling circuit
1.4.1.3|Annulus
1.4.1.4|Injector manifold
1.4.2|Thrust chamber & nozzle
1.4.2.1|Regen-cooled chamber
1.4.2.2|Nozzle / throat
1.4.2.3|Chamber material
1.4.2.4|Seals
1.4.2.5|Engine body
1.4.3|Ignition system
1.4.3.1|Igniter
1.4.3.2|Ignition driver / sequencing
1.5|Flight control actuation
1.5.1|Thrust vector control (TVC)
1.5.1.1|TVC gimbal assembly
1.5.1.2|TVC linear actuators x2
1.5.1.3|TVC mounting bands x2
1.5.1.4|TVC manifold + fittings
1.5.1.5|Spacers
1.5.2|Throttle
1.5.2.1|Throttle valve + motor / ESC
1.5.2.2|EPR valve
1.5.2.3|Stepper / linear actuator
1.5.3|Roll control system (RCS)
1.5.3.1|RCS thruster ring
1.5.3.2|RCS pneumatic solenoids
1.5.3.3|Air directional control valves x9
1.5.3.4|Air actuators for ball valves
1.6|Avionics
1.6.1|Primary flight computer (PFC)
1.6.1.1|STM32H7 MCU board
1.6.1.2|VectorNav IMU / AHRS
1.6.1.3|Barometer
1.6.1.4|RTK GNSS module
1.6.1.5|CM5 co-processor
1.6.1.6|FPGA (TBD)
1.6.2|Engine control & drivers
1.6.2.1|Engine control unit (ECU)
1.6.2.2|Electronic throttle controller
1.6.2.3|EPR board
1.6.2.4|Linear actuator driver
1.6.2.5|H-bridges, gate drivers
1.6.2.6|Valve / servo drivers
1.6.3|Data acquisition & sensors
1.6.3.1|DAQ board
1.6.3.2|Pressure transducers
1.6.3.3|Thermocouples + amps
1.6.3.4|Downward LiDAR
1.6.3.5|Load cell
1.6.4|Communications
1.6.4.1|Comm control module
1.6.4.2|LoRa transceiver
1.6.4.3|RTK correction link
1.6.4.4|Antennas
1.6.4.5|SD card logger
1.6.5|Power
1.6.5.1|Power distribution unit
1.6.5.2|Battery + BMS
1.6.5.3|Regulators
1.6.6|Harness & data bus
1.6.6.1|CAN FD bus
1.6.6.2|Wiring harness, connectors
1.6.6.3|EMI shielding
1.6.7|Flight software
1.6.7.1|Zephyr RTOS + BSP
1.6.7.2|State estimation & navigation
1.6.7.3|Guidance & control
1.6.7.4|Mission / landing sequencing
1.6.7.5|Fault detection & safety
1.6.7.6|Telemetry & logging
1.7|Ground support equipment (GSE)
1.7.1|Ground station
1.7.1.1|Command & control software
1.7.1.2|Telemetry receiver
1.7.1.3|Directional antenna
1.7.1.4|RTK base station
1.7.1.5|Laptop / phone UI
1.7.2|Fill & pressurization system
1.7.2.1|HP N2 / He bottles
1.7.2.2|N2O supply bottle
1.7.2.3|Fuel fill source
1.7.2.4|Fill umbilicals + QDs
1.7.2.5|Servo fill valves
1.7.2.6|GSE controller
1.7.3|Test & launch stand
1.7.3.1|Static-fire stand
1.7.3.2|Load cell mount
1.7.3.3|Launch / landing pad
1.8|Integration & test (proposed)
1.8.1|Vehicle integration
1.8.2|Integrated test campaign`;

const OWNERS = { '1.1': 'lead1', '1.2': 'lead1', '1.3': 'lead2', '1.7': 'lead2', '1.4': 'lead3', '1.5': 'lead4', '1.6': 'lead5', '1.8': 'pm' };

const CHARTERS = {
  '1.1': ['Frame, plates, enclosures and landing legs for the hop vehicle.', 'Frame assembly, landing legs, enclosure, drawings, FEA report', 'Frame carries 3 kN thrust at 1.5x margin; legs absorb 2 m/s touchdown with no yield', '1.2 tank mounts, 1.5 TVC base plate, 1.6 enclosure'],
  '1.2': ['Fuel and N2O tanks, bulkheads, pistons and mounts.', 'Two flight tanks, proof-test report', 'Hydrostatic proof to 1.5x MEOP with no leak or yield', '1.1 truss, 1.3 feed / vent ports'],
  '1.3': ['Pressurant, fuel and oxidizer feed, vent and drain systems.', 'Plumbed feed system, P&ID rev C, leak-test log', 'Leak-free at MEOP for 10 min; cold-flow mass flow within 5% of prediction', '1.2 tank ports, 1.4 injector inlets, 1.6.3 sensors'],
  '1.4': ['Pintle injector, regen chamber, igniter; injector test ladder to 3 kN.', 'Engine assembly, injector rev B, test reports per ladder step', '3 kN hot-fire, 3 consecutive good runs, stable Pc, no hot spots', '1.3 feed lines, 1.5 TVC gimbal, 1.6.2 ECU'],
  '1.5': ['TVC gimbal, throttle valve and RCS.', 'TVC, throttle and RCS assemblies, bench test reports', 'TVC bandwidth >= 5 Hz; throttle 40-100% repeatable; RCS roll hold +/- 5 deg', '1.1 base plate, 1.4 engine, 1.6.2 drivers'],
  '1.6': ['Flight computer, engine control, DAQ, comms, power, harness and flight software.', 'PFC rev B, ECU, DAQ, harness, flight software release for hop', 'HIL sim passes hop profile; DAQ logs all sensors at >= 500 Hz', '1.3 sensors, 1.5 actuators, 1.7 ground station'],
  '1.7': ['Ground station, fill & pressurization system, static-fire stand and pad.', 'Stand, fill cart, ground station software', 'Stand proof-loaded to 2x thrust; remote fill and abort from 100 m standoff', '1.3 fill QDs, 1.6.4 comms, test site'],
  '1.8': ['Integrate the vehicle and run static fire and tethered hop.', 'Integrated vehicle, test reports, hop data', 'Integrated static fire and tethered hop to 2 m with controlled landing', 'All L2'],
};

// Work packages: [id, wbsId, phase, name, tasks]; task = [name, o, m, p, opts]
// Tasks inside one work package chain finish-to-start unless opts.deps is given.
const WPS = [
  ['wp-st-air', '1.1.1', 'design', 'Airframe design', [
    ['Requirements & loads', 25, 30, 40, { key: 'req-st', start: '2026-11-02', status: 'done', pct: 100 }],
    ['Prelim frame design', 30, 38, 55, { key: 'pd-st', deps: ['G-SRR'], status: 'in_progress', pct: 10 }],
    ['Detailed frame design + FEA', 30, 40, 60, { key: 'dd-st', deps: ['G-PDR'] }]]],
  ['wp-st-air-b', '1.1.1', 'build', 'Frame build', [
    ['Procure rails & brackets', 10, 14, 25, { deps: ['G-CDR'] }],
    ['Machine & assemble frame', 20, 25, 40, { key: 'b-frame' }]]],
  ['wp-st-pl', '1.1.2', 'build', 'Plates & decks', [
    ['Plate layout', 10, 14, 20, { deps: ['pd-st'] }],
    ['Machine plates', 12, 16, 25, { key: 'b-plates', deps: ['G-CDR'] }]]],
  ['wp-st-enc', '1.1.3', 'build', 'Enclosure & mounts', [
    ['Avionics enclosure design', 12, 15, 22, { deps: ['G-PDR'] }],
    ['Fabricate enclosure & mounts', 10, 14, 21, { key: 'b-enc', deps: ['G-CDR'] }]]],
  ['wp-st-leg', '1.1.4', 'design', 'Landing legs', [
    ['Leg concept & drop analysis', 20, 25, 40, { deps: ['G-SRR'] }],
    ['Leg detailed design', 20, 28, 45, { deps: ['G-PDR'] }],
    ['Build legs', 18, 24, 35, { deps: ['G-CDR'] }],
    ['Leg drop test', 4, 6, 12, { key: 't-legs', ladder: true, pass: 'Absorbs 2 m/s touchdown, no yield, rebound < 10 cm' }]]],

  ['wp-tk-d', '1.2.1', 'design', 'Tank design', [
    ['Requirements & tank sizing', 20, 28, 35, { key: 'req-tk', start: '2026-11-02', status: 'done', pct: 100 }],
    ['Wall & bulkhead calcs', 25, 35, 50, { key: 'pd-tk', deps: ['G-SRR'], status: 'in_progress', pct: 15 }],
    ['Bulkhead detailed design', 25, 30, 45, { key: 'dd-tk', deps: ['G-PDR'] }]]],
  ['wp-tk-b', '1.2.2', 'build', 'Tank build & proof', [
    ['Machine tanks & bulkheads', 25, 35, 55, { deps: ['G-CDR'] }],
    ['Hydrostatic proof test', 3, 5, 10, { key: 't-proof', ladder: true, pass: 'Hold 1.5x MEOP for 5 min, no leak, no permanent strain' }]]],
  ['wp-tk-m', '1.2.4', 'build', 'Tank mounts', [
    ['Mount ring design', 8, 10, 15, { deps: ['pd-tk'] }],
    ['Fabricate mount rings', 8, 12, 20, { key: 'b-mounts', deps: ['G-CDR'] }]]],

  ['wp-fl-p', '1.3.1', 'design', 'Pressurant system', [
    ['P&ID freeze & component select', 25, 32, 45, { key: 'req-fl', start: '2026-11-02', status: 'in_progress', pct: 80 }],
    ['COPV + regulator procurement', 45, 60, 90, { key: 'copv', deps: ['G-SRR'] }],
    ['Pressurant leak & regulator test', 5, 7, 14, { key: 't-press', ladder: true, pass: 'Regulator holds 1000 psi +/- 3% over full blowdown; no leaks at 4500 psi' }]]],
  ['wp-fl-f', '1.3.2', 'build', 'Feed systems', [
    ['Feed line routing', 15, 20, 30, { key: 'pd-fl', deps: ['G-SRR'] }],
    ['Plumb fuel & ox feed', 20, 28, 45, { key: 'b-feed', deps: ['G-CDR', 'copv'] }],
    ['Cold-flow water test', 4, 6, 10, { key: 't-cold', ladder: true, pass: 'Mass flow within 5% of prediction at 3 set points' }]]],
  ['wp-gse-st', '1.7.3', 'build', 'Static-fire stand', [
    ['Stand design', 15, 20, 30, { key: 'req-gse', start: '2026-11-09', status: 'in_progress', pct: 50 }],
    ['Build static-fire stand', 20, 28, 40, { key: 'b-stand' }],
    ['Stand proof load', 2, 3, 7, { key: 't-stand', ladder: true, pass: 'Proof-loaded to 2x rated thrust (6 kN), deflection < 1 mm' }]]],
  ['wp-gse-fill', '1.7.2', 'build', 'Fill & pressurization cart', [
    ['Fill cart design', 15, 20, 30, { deps: ['G-SRR'] }],
    ['Build fill cart', 20, 25, 40, { key: 'b-fill' }],
    ['Remote fill & abort test', 3, 5, 10, { key: 't-fill', ladder: true, pass: 'Remote fill and abort from 100 m standoff, 3 of 3 runs' }]]],
  ['wp-gse-gs', '1.7.1', 'build', 'Ground station', [
    ['Command & control software', 30, 40, 60, { deps: ['G-SRR'] }],
    ['RTK base & antenna setup', 8, 10, 18, { key: 'b-gs' }]]],

  ['wp-pr-inj', '1.4.1', 'design', 'Injector design', [
    ['Engine requirements', 20, 28, 40, { key: 'req-pr', start: '2026-11-02', status: 'in_progress', pct: 85 }],
    ['Pintle injector prelim design', 25, 32, 50, { key: 'pd-inj', deps: ['G-SRR'] }],
    ['Machine injector rev A', 12, 16, 28, { key: 'b-injA' }],
    ['Injector detailed design (rev B)', 25, 30, 45, { key: 'dd-inj', deps: ['G-PDR'] }]]],
  ['wp-pr-lad', '1.4.1', 'test', 'Injector test ladder', [
    ['Water cold-flow, rev A', 3, 5, 10, { key: 'lad-0', deps: ['b-injA', 't-stand'], ladder: true, pass: 'Cd within +/- 5% of design; even spray pattern' }],
    ['500 N hot-fire', 5, 7, 14, { key: 'lad-1', deps: ['G-TRR1'], ladder: true, pass: 'Stable Pc (< 5% oscillation), 3 good runs' }],
    ['1 kN hot-fire', 5, 7, 14, { key: 'lad-2', ladder: true, pass: 'Stable Pc, no hot spots on chamber, c* eff >= 80%' }],
    ['2 kN hot-fire', 6, 9, 18, { key: 'lad-3', ladder: true, pass: 'Stable Pc, wall temps under limit, c* eff >= 83%' }],
    ['3 kN full-thrust hot-fire', 7, 10, 21, { key: 'lad-4', ladder: true, pass: '3 kN +/- 5%, 3 consecutive good runs, c* eff >= 85%, no hot spots' }]]],
  ['wp-pr-ch', '1.4.2', 'build', 'Chamber & nozzle', [
    ['Regen chamber thermal design', 25, 35, 55, { key: 'pd-ch', deps: ['G-SRR'] }],
    ['Fabricate chamber (vendor)', 30, 40, 70, { key: 'b-ch', deps: ['G-PDR'] }]]],
  ['wp-pr-ig', '1.4.3', 'test', 'Igniter', [
    ['Igniter design & build', 15, 20, 30, { deps: ['G-SRR'] }],
    ['Igniter test', 3, 5, 10, { key: 't-ign', ladder: true, pass: '10 of 10 lights, < 200 ms ignition delay' }]]],

  ['wp-fc-tvc', '1.5.1', 'design', 'TVC', [
    ['Actuation requirements', 20, 25, 35, { key: 'req-fc', start: '2026-11-02', status: 'done', pct: 100 }],
    ['TVC gimbal prelim design', 20, 30, 45, { key: 'pd-tvc', deps: ['G-SRR'], status: 'in_progress', pct: 5 }],
    ['TVC detailed design', 20, 25, 40, { deps: ['G-PDR'] }],
    ['Build gimbal + actuators', 20, 28, 45, { deps: ['G-CDR'] }],
    ['TVC bench test', 5, 7, 14, { key: 't-tvc', ladder: true, pass: 'Bandwidth >= 5 Hz, +/- 5 deg range, no backlash > 0.2 deg' }]]],
  ['wp-fc-thr', '1.5.2', 'test', 'Throttle', [
    ['Throttle valve design', 25, 30, 45, { key: 'pd-thr', deps: ['G-SRR'] }],
    ['Build throttle assembly', 15, 20, 35, { key: 'b-thr', deps: ['G-PDR'] }],
    ['Throttle sweep test', 4, 6, 12, { key: 't-thr', ladder: true, pass: '40-100% sweep repeatable within 3%, response < 150 ms' }]]],
  ['wp-fc-rcs', '1.5.3', 'build', 'RCS', [
    ['RCS design', 20, 25, 40, { deps: ['G-PDR'] }],
    ['Build RCS ring', 15, 20, 30, { key: 'b-rcs', deps: ['G-CDR'] }]]],

  ['wp-av-pfc', '1.6.1', 'design', 'Flight computer', [
    ['Avionics architecture & ICDs', 20, 28, 40, { key: 'req-av', start: '2026-11-02', status: 'in_progress', pct: 90 }],
    ['PFC board rev A', 30, 40, 60, { key: 'pd-pfc', deps: ['G-SRR'] }],
    ['PFC rev A bring-up', 10, 14, 25, { key: 'b-pfcA', deps: ['G-PDR'] }],
    ['PFC rev B', 25, 30, 50, { key: 'b-pfcB', deps: ['G-CDR'] }]]],
  ['wp-av-daq', '1.6.3', 'build', 'DAQ & sensors', [
    ['DAQ board + sensors', 20, 28, 45, { key: 'b-daq', deps: ['G-SRR'] }],
    ['DAQ verification on stand', 3, 5, 10, { key: 't-daq', deps: ['b-daq', 'b-stand'], ladder: true, pass: 'All channels logging at >= 500 Hz, < 1% dropped samples' }]]],
  ['wp-av-ecu', '1.6.2', 'build', 'Engine control', [
    ['ECU firmware & drivers', 30, 40, 60, { key: 'b-ecu', deps: ['G-PDR'] }]]],
  ['wp-av-fsw', '1.6.7', 'test', 'Flight software', [
    ['State estimation', 30, 40, 60, { deps: ['G-PDR'] }],
    ['Guidance & control', 30, 40, 65, { key: 'b-gnc' }],
    ['HIL sim of hop profile', 8, 12, 25, { key: 't-hil', ladder: true, pass: '100 Monte Carlo hops, 100% land inside 1 m circle' }]]],

  ['wp-it-int', '1.8.1', 'integrate', 'Vehicle integration', [
    ['Integrate structure + tanks + feed', 12, 18, 30, { key: 'int-1', deps: ['b-frame', 'b-plates', 'b-mounts', 't-cold', 't-proof', 't-press'] }],
    ['Integrate engine, actuators, avionics', 12, 16, 28, { key: 'int-2', deps: ['int-1', 'b-ch', 'b-enc', 'b-rcs', 'b-pfcB', 'b-ecu', 't-tvc', 't-thr', 'lad-4'] }]]],
  ['wp-it-test', '1.8.2', 'test', 'Integrated test campaign', [
    ['Integrated static fire', 5, 8, 18, { key: 'it-sf', deps: ['int-2', 't-fill'], ladder: true, pass: 'Full-duration static fire with throttle and TVC sweep, no aborts' }],
    ['Tethered hop campaign', 7, 12, 25, { key: 'it-hop', deps: ['G-TRR2'], ladder: true, pass: 'Tethered hop to 2 m, 5 s hover, controlled landing' }]]],
];

const GATES = [
  ['G-SRR', 'SRR', 'System requirements review', ['req-st', 'req-tk', 'req-fl', 'req-pr', 'req-fc', 'req-av'], 'Requirements, ICD list and WBS v1 agreed; every L2 has a signed charter'],
  ['G-PDR', 'PDR', 'Preliminary design review', ['pd-st', 'pd-tk', 'pd-fl', 'pd-inj', 'pd-ch', 'pd-tvc', 'pd-thr', 'pd-pfc'], 'Prelim designs meet requirements with margin; long-lead items ordered'],
  ['G-TRR1', 'TRR-1', 'Engine test readiness (hot-fire)', ['lad-0', 't-ign', 't-daq', 'b-fill'], 'Stand proofed, DAQ verified, cold-flow passed, safety plan signed by EH&S'],
  ['G-CDR', 'CDR', 'Critical design review', ['dd-st', 'dd-tk', 'dd-inj', 'lad-2'], 'Build-to drawings released; analyses closed; 1 kN hot-fire data folded in'],
  ['G-TRR2', 'TRR-2', 'Hop test readiness', ['it-sf', 't-hil', 't-legs', 'b-gs'], 'Static fire passed, HIL sim passed, tether and range safety plan approved'],
];

// Durations above are 'focused' days; SCALE stretches them for a part-time student team.
const SCALE = 1.5;

export function buildSeed() {
  const wbs = WBS_TEXT.trim().split('\n').map(line => {
    const [id, name] = line.split('|');
    const level = id.split('.').length;
    const parent = level === 1 ? null : id.split('.').slice(0, -1).join('.');
    const el = { id, name, parent, level };
    if (level === 2) {
      el.owner = OWNERS[id];
      const c = CHARTERS[id];
      el.charter = { scope: c[0], deliverables: c[1], acceptance: c[2], interfaces: c[3], version: 1,
        signedLead: id === '1.4' || id === '1.1' ? '2026-11-20' : null, signedPM: '2026-11-18' };
    }
    return el;
  });

  const people = [
    { id: 'pm', name: 'Casey', title: 'Chief engineer / PM', role: 'pm', username: 'pm', password: 'halo' },
    ...[1, 2, 3, 4, 5].map(n => ({ id: 'lead' + n, name: 'Lead ' + n, title: 'Subteam lead', role: 'lead', username: 'lead' + n, password: 'halo' })),
  ];

  const workPackages = [];
  const tasks = [];
  const keyToId = {};
  for (const [wpId, wbsId, phase, name, list] of WPS) {
    workPackages.push({ id: wpId, wbsId, phase, name });
    let prev = null;
    list.forEach(([tname, o0, m0, p0, opts = {}], i) => {
      const [o, m, p] = [o0, m0, p0].map(x => Math.round(x * SCALE));
      const id = opts.key || `${wpId}-${i + 1}`;
      tasks.push({
        id, wpId, name: tname, start: opts.start || null, dur: { o, m, p },
        deps: opts.deps ? [...opts.deps] : (prev ? [prev] : []),
        status: opts.status || 'not_started', pct: opts.pct || 0,
        ladder: !!opts.ladder, pass: opts.pass || '', milestone: false,
      });
      keyToId[id] = id;
      prev = id;
    });
  }
  for (const [id, type, name, deps, criteria] of GATES) {
    tasks.push({ id, wpId: null, name, gateType: type, milestone: true, start: null, dur: { o: 0, m: 0, p: 0 }, deps, status: 'not_started', pct: 0, criteria });
  }
  tasks.push({ id: 'G-HOP', wpId: null, name: 'First tethered hop', gateType: 'MS', milestone: true, start: null, dur: { o: 0, m: 0, p: 0 }, deps: ['it-hop'], status: 'not_started', pct: 0, criteria: 'Hop campaign complete' });

  const config = {
    projectStart: '2026-11-02', projectEnd: '2027-10-31',
    reviewCycleDays: 7, checkinIntervalDays: 2, cycleStart: '2026-11-23',
    slipThresholdDays: 7, reminderDaysBefore: 3,
  };

  // Team members: internal profiles kept by leads (no logins). One person can be on several teams.
  const M_ = (id, name, description, email, phone, teams) => ({ id, name, description, email, phone, teams });
  const members = [
    M_('M-1', 'Alex Rivera', 'Frame CAD and FEA. Shop-certified on the mill.', 'alex.rivera@example.edu', '(805) 555-0101', ['lead1']),
    M_('M-2', 'Sam Patel', 'Tank and bulkhead design; runs the hydrostatic proof.', 'sam.patel@example.edu', '', ['lead1']),
    M_('M-3', 'Jordan Lee', 'Landing legs and drop-test rig.', 'jordan.lee@example.edu', '(805) 555-0103', ['lead1', 'lead4']),
    M_('M-4', 'Taylor Nguyen', 'P&ID owner and pressurant procurement.', 'taylor.nguyen@example.edu', '(805) 555-0104', ['lead2']),
    M_('M-5', 'Riley Chen', 'Static-fire stand and fill cart.', 'riley.chen@example.edu', '', ['lead2', 'lead3']),
    M_('M-6', 'Morgan Diaz', 'Pintle injector CFD and cold-flow testing.', 'morgan.diaz@example.edu', '(805) 555-0106', ['lead3']),
    M_('M-7', 'Casey Park', 'Regen chamber thermal analysis; vendor contact.', 'casey.park@example.edu', '', ['lead3']),
    M_('M-8', 'Jamie Brooks', 'TVC gimbal mechanism and actuators.', 'jamie.brooks@example.edu', '(805) 555-0108', ['lead4']),
    M_('M-9', 'Drew Kim', 'PFC board layout and bring-up.', 'drew.kim@example.edu', '(805) 555-0109', ['lead5']),
    M_('M-10', 'Avery Shah', 'Flight software: state estimation and HIL sim.', 'avery.shah@example.edu', '', ['lead5', 'lead4']),
    M_('M-11', 'Quinn Ortiz', 'DAQ board and sensors.', 'quinn.ortiz@example.edu', '(805) 555-0111', ['lead5', 'lead2']),
  ];
  const assign = (taskId, list) => { const t = tasks.find(x => x.id === taskId); if (t) t.assignees = list.map(([memberId, remind, daysBefore]) => ({ memberId, remind, daysBefore })); };
  tasks.forEach(t => { t.assignees = t.assignees || []; });
  assign('pd-st', [['M-1', true, 3]]);
  assign('pd-tk', [['M-2', true, 3]]);
  assign('wp-st-leg-1', [['M-3', true, 5]]);
  assign('req-fl', [['M-4', true, 21]]);
  assign('copv', [['M-4', true, 14]]);
  assign('req-gse', [['M-5', true, 7]]);
  assign('b-stand', [['M-5', false, 3]]);
  assign('req-pr', [['M-6', true, 30], ['M-7', false, 3]]);
  assign('pd-inj', [['M-6', true, 5]]);
  assign('pd-ch', [['M-7', true, 5]]);
  assign('pd-tvc', [['M-8', true, 3], ['M-3', false, 3]]);
  assign('req-av', [['M-9', true, 3], ['M-10', true, 3]]);
  assign('b-daq', [['M-11', true, 7]]);

  // Baseline v1: the plan as first agreed.
  const sched1 = computeSchedule(tasks);
  const baseline1 = { version: 1, at: '2026-11-09T18:00:00Z', by: 'pm', note: 'Initial plan after kickoff', crIds: [], inputs: planInputs(tasks), tasks: snapshotTimes(sched1) };

  // Approved CR-1 (before v2): ground station start pushed for shared antenna order.
  const t = id => tasks.find(x => x.id === id);
  const bump = (id, add) => { const d = t(id).dur; return { o: d.o + Math.round(add * 0.7), m: d.m + add, p: d.p + Math.round(add * 1.4) }; };
  const cr1Before = { ...t('b-stand').dur };
  t('b-stand').dur = bump('b-stand', 3);
  const cr1After = { ...t('b-stand').dur };
  const sched2 = computeSchedule(tasks);
  const baseline2 = { version: 2, at: '2026-11-23T19:00:00Z', by: 'pm', note: 'CR-1 approved', crIds: ['CR-1'], inputs: planInputs(tasks), tasks: snapshotTimes(sched2) };

  // Drift after v2 (current prediction): COPV supplier quoted ~6 more weeks.
  t('copv').dur = bump('copv', 50);
  t('req-pr').pct = 85;

  const changeRequests = [
    { id: 'CR-1', leadId: 'lead2', createdAt: '2026-11-19T16:00:00Z', state: 'approved',
      changes: [{ taskId: 'b-stand', before: { start: null, dur: cr1Before }, after: { start: null, dur: cr1After } }],
      reason: 'supplier', justification: 'Steel tube for the stand ships 2 days later than quoted. Adds a small slip to stand build.',
      impact: { gates: [], leads: [] }, comment: 'Approved. Order the spare load cell at the same time.', decidedAt: '2026-11-23T19:00:00Z' },
    { id: 'CR-2', leadId: 'lead4', createdAt: '2026-11-20T21:00:00Z', state: 'returned',
      changes: [{ taskId: 'pd-thr', before: { start: null, dur: { ...t('pd-thr').dur } }, after: { start: null, dur: bump('pd-thr', 14) } }],
      reason: 'people', justification: 'Two members out for midterms.',
      impact: { gates: [{ id: 'G-PDR', days: 7 }], leads: [] }, comment: 'Returned: show whether splitting the valve design lets PDR hold.', decidedAt: '2026-11-22T17:00:00Z' },
    { id: 'CR-3', leadId: 'lead3', createdAt: '2026-11-27T02:00:00Z', state: 'submitted',
      changes: [{ taskId: 'pd-inj', before: { start: null, dur: { ...t('pd-inj').dur } }, after: { start: null, dur: bump('pd-inj', 12) } }],
      reason: 'test', justification: 'CFD of the pintle shows Cd 12% below target. Need one more design iteration of the slot geometry before machining rev A.',
      impact: null, comment: '', decidedAt: null },
    { id: 'CR-4', leadId: 'lead5', createdAt: '2026-11-28T03:00:00Z', state: 'submitted',
      changes: [{ taskId: 'b-daq', before: { start: null, dur: { ...t('b-daq').dur } }, after: { start: null, dur: bump('b-daq', 10) } }],
      reason: 'design', justification: 'Adding the load-cell amplifier and two more thermocouple channels to the DAQ board for the hot-fire campaign.',
      impact: null, comment: '', decidedAt: null },
  ];

  const checkins = [
    ck('lead1', '2026-11-26T20:00:00Z', [['pd-st', 'on_track', 10, 'Load cases drafted'], ['pd-tk', 'on_track', 15, '']], ''),
    ck('lead2', '2026-11-27T18:00:00Z', [['req-fl', 'at_risk', 80, 'Regulator vendor slow to reply'], ['req-gse', 'on_track', 50, '']], 'COPV quote came back about 7 weeks longer.'),
    ck('lead3', '2026-11-27T22:00:00Z', [['req-pr', 'on_track', 85, 'Mixture ratio settled at 4.0']], 'Filed CR-3 for injector iteration.'),
    ck('lead4', '2026-11-22T19:00:00Z', [['pd-tvc', 'on_track', 5, '']], ''),
    ck('lead5', '2026-11-25T17:00:00Z', [['req-av', 'on_track', 90, 'ICD draft out for review']], ''),
    ck('lead1', '2026-11-24T20:00:00Z', [['req-st', 'done', 100, 'Signed off']], ''),
    ck('lead2', '2026-11-25T18:00:00Z', [['req-fl', 'on_track', 70, '']], ''),
  ];

  const decisions = [
    { id: 'D-1', at: '2026-11-09T18:00:00Z', by: 'pm', title: 'Baseline v1 adopted', rationale: 'Plan agreed at kickoff with all five leads.', links: ['baseline v1'] },
    { id: 'D-2', at: '2026-11-22T17:00:00Z', by: 'pm', title: 'CR-2 returned (throttle design slip)', rationale: 'Slip pushes PDR 7 days. Asked Lead 4 to look at splitting the work first.', links: ['CR-2'] },
    { id: 'D-3', at: '2026-11-23T19:00:00Z', by: 'pm', title: 'CR-1 approved, baseline v2', rationale: 'Small stand slip, no gate impact. Spare load cell ordered.', links: ['CR-1', 'baseline v2'] },
  ];

  const state = {
    schemaVersion: 2, config, people, members, wbs, workPackages, tasks, checkins, changeRequests,
    baselines: [baseline1, baseline2], decisions, outbox: [], published: null,
  };
  state.published = rollupPublic(state, baseline1, '2026-11-10T18:00:00Z', 'First public schedule.');
  return state;

  function ck(leadId, at, items, note) {
    return { id: 'CK-' + leadId + '-' + at.slice(0, 10), leadId, at, items: items.map(([taskId, status, pct, n]) => ({ taskId, status, pct, note: n })), note };
  }
}

