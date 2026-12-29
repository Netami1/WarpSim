;; Full dt only. See advance in thermal.ts for short steps and fallback.
;; Rebuild with scripts/build-thermal.mjs.
(module
  (import "env" "memory" (memory 1))
  ;; Expand each of two flag bytes to a full 64-bit selection mask.
  (func $flags (param $address i32) (result v128)
    (i8x16.ne
      (i8x16.shuffle 0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 1
        (v128.load16_splat (local.get $address)) (v128.const i64x2 0 0))
      (v128.const i64x2 0 0)))

  (func (export "advance")
    (param $end i32) (param $prev i32) (param $next i32) (param $src i32) (param $g i32)
    (param $C i32) (param $total i32) (param $dep i32) (param $eps i32) (param $tab i32) (param $implicit i32)
    (param $dt f64) (param $cut f64) (param $Ts f64) (param $cte f64) (param $hot f64) (param $spacing f64)
    (local $v i32) (local $i i32) (local $t f64) (local $x f64) (local $rate f64) (local $target f64) (local $e f64)
    (local $temp v128) (local $q v128) (local $c v128) (local $gs v128) (local $result v128)
    (local $seconds v128) (local $mask v128)
    (local $indices v128) (local $frac v128) (local $rates v128) (local $lo v128) (local $hi v128)
    (local.set $seconds (f64x2.splat (local.get $dt)))
    (loop $step
      (local.set $temp (v128.load (i32.add (local.get $prev) (local.get $v))))
      ;; Face weights are interleaved by pair. Gather temperatures from the
      ;; two six-index rows, keeping the same left-to-right sum in each lane.
      (v128.load offset=0 (local.get $g))
      (v128.load64_lane 1 (i32.add (local.get $prev) (i32.shl (i32.load offset=24 (local.get $src)) (i32.const 3)))
        (v128.load64_zero (i32.add (local.get $prev) (i32.shl (i32.load offset=0 (local.get $src)) (i32.const 3)))))
      local.get $temp f64x2.sub f64x2.mul
      (v128.load offset=16 (local.get $g))
      (v128.load64_lane 1 (i32.add (local.get $prev) (i32.shl (i32.load offset=28 (local.get $src)) (i32.const 3)))
        (v128.load64_zero (i32.add (local.get $prev) (i32.shl (i32.load offset=4 (local.get $src)) (i32.const 3)))))
      local.get $temp f64x2.sub f64x2.mul f64x2.add
      (v128.load offset=32 (local.get $g))
      (v128.load64_lane 1 (i32.add (local.get $prev) (i32.shl (i32.load offset=32 (local.get $src)) (i32.const 3)))
        (v128.load64_zero (i32.add (local.get $prev) (i32.shl (i32.load offset=8 (local.get $src)) (i32.const 3)))))
      local.get $temp f64x2.sub f64x2.mul f64x2.add
      (v128.load offset=48 (local.get $g))
      (v128.load64_lane 1 (i32.add (local.get $prev) (i32.shl (i32.load offset=36 (local.get $src)) (i32.const 3)))
        (v128.load64_zero (i32.add (local.get $prev) (i32.shl (i32.load offset=12 (local.get $src)) (i32.const 3)))))
      local.get $temp f64x2.sub f64x2.mul f64x2.add
      (v128.load offset=64 (local.get $g))
      (v128.load64_lane 1 (i32.add (local.get $prev) (i32.shl (i32.load offset=40 (local.get $src)) (i32.const 3)))
        (v128.load64_zero (i32.add (local.get $prev) (i32.shl (i32.load offset=16 (local.get $src)) (i32.const 3)))))
      local.get $temp f64x2.sub f64x2.mul f64x2.add
      (v128.load offset=80 (local.get $g))
      (v128.load64_lane 1 (i32.add (local.get $prev) (i32.shl (i32.load offset=44 (local.get $src)) (i32.const 3)))
        (v128.load64_zero (i32.add (local.get $prev) (i32.shl (i32.load offset=20 (local.get $src)) (i32.const 3)))))
      local.get $temp f64x2.sub f64x2.mul f64x2.add
      local.set $q
      (local.set $i (i32.shr_u (local.get $v) (i32.const 3)))
      (local.set $c (v128.load (i32.add (local.get $C) (local.get $v))))
      (local.set $result (f64x2.add (local.get $temp)
        (f64x2.div (f64x2.mul (local.get $seconds) (local.get $q)) (local.get $c))))
      (if (i32.load16_u (i32.add (local.get $implicit) (local.get $i)))
        (then
          (local.set $gs (v128.load (i32.add (local.get $total) (local.get $v))))
          (local.set $mask (call $flags (i32.add (local.get $implicit) (local.get $i))))
          (local.set $result (v128.bitselect
            (f64x2.div
              (f64x2.add (f64x2.mul (local.get $c) (local.get $temp))
                (f64x2.mul (local.get $seconds) (f64x2.add (local.get $q) (f64x2.mul (local.get $gs) (local.get $temp)))))
              (f64x2.add (local.get $c) (f64x2.mul (local.get $seconds) (local.get $gs))))
            (local.get $result) (local.get $mask)))))
      (local.set $mask (call $flags (i32.add (local.get $dep) (local.get $i))))
      (v128.store (i32.add (local.get $next) (local.get $v)) (v128.bitselect (local.get $result)
        (v128.load (i32.add (local.get $next) (local.get $v))) (local.get $mask)))
      (local.set $src (i32.add (local.get $src) (i32.const 48)))
      (local.set $g (i32.add (local.get $g) (i32.const 96)))
      (local.set $v (i32.add (local.get $v) (i32.const 16)))
      (br_if $step (i32.lt_u (local.get $v) (local.get $end))))

    ;; Strain depends only on the new temperature at this voxel.
    (local.set $v (i32.const 0))
    (loop $relax
      ;; Interpolate only pairs of deposited voxels in the table range.
      ;; Handle a lone tail, gaps, hot and mixed pairs one voxel at a time.
      (block $scalar
        (br_if $scalar (i32.ge_u (i32.add (local.get $v) (i32.const 8)) (local.get $end)))
        (local.set $temp (v128.load (i32.add (local.get $next) (local.get $v))))
        (if (i64x2.all_true (f64x2.lt (local.get $temp) (f64x2.splat (local.get $cut))))
          (then
            (local.set $v (i32.add (local.get $v) (i32.const 16)))
            (br_if $relax (i32.lt_u (local.get $v) (local.get $end))) (return)))
        (local.set $i (i32.add (local.get $dep) (i32.shr_u (local.get $v) (i32.const 3))))
        (br_if $scalar (i32.eqz (i32.mul (i32.load8_u (local.get $i)) (i32.load8_u offset=1 (local.get $i)))))
        (br_if $scalar (i32.eqz (i64x2.all_true (v128.and
          (f64x2.ge (local.get $temp) (f64x2.splat (local.get $cut)))
          (f64x2.lt (local.get $temp) (f64x2.splat (local.get $Ts)))))))
        (local.set $frac (f64x2.div (f64x2.sub (local.get $temp) (f64x2.splat (local.get $cut)))
          (f64x2.splat (local.get $spacing))))
        (local.set $indices (i32x4.trunc_sat_f64x2_s_zero (local.get $frac)))
        (local.set $frac (f64x2.sub (local.get $frac) (f64x2.convert_low_i32x4_s (local.get $indices))))
        (local.set $lo (v128.load (i32.add (local.get $tab)
          (i32.shl (i32x4.extract_lane 0 (local.get $indices)) (i32.const 3)))))
        (local.set $hi (v128.load (i32.add (local.get $tab)
          (i32.shl (i32x4.extract_lane 1 (local.get $indices)) (i32.const 3)))))
        ;; Transpose the two adjacent table samples for each lane.
        (local.set $rates (i8x16.shuffle 0 1 2 3 4 5 6 7 16 17 18 19 20 21 22 23 (local.get $lo) (local.get $hi)))
        (local.set $rates (f64x2.add (local.get $rates) (f64x2.mul (local.get $frac)
          (f64x2.sub (i8x16.shuffle 8 9 10 11 12 13 14 15 24 25 26 27 28 29 30 31 (local.get $lo) (local.get $hi))
            (local.get $rates)))))
        (local.set $result (f64x2.mul (f64x2.splat (local.get $cte))
          (f64x2.sub (local.get $temp) (f64x2.splat (local.get $Ts)))))
        (local.set $lo (v128.load (i32.add (local.get $eps) (local.get $v))))
        (v128.store (i32.add (local.get $eps) (local.get $v))
          (f64x2.add (local.get $lo) (f64x2.mul (f64x2.sub (local.get $result) (local.get $lo)) (local.get $rates))))
        (local.set $v (i32.add (local.get $v) (i32.const 16)))
        (br_if $relax (i32.lt_u (local.get $v) (local.get $end))) (return))
      (block $skip
        (local.set $t (f64.load (i32.add (local.get $next) (local.get $v))))
        (br_if $skip (i32.eqz (i32.load8_u (i32.add (local.get $dep) (i32.shr_u (local.get $v) (i32.const 3))))))
        (br_if $skip (f64.lt (local.get $t) (local.get $cut)))
        (if (f64.ge (local.get $t) (local.get $Ts))
          (then (local.set $target (f64.const 0)) (local.set $rate (local.get $hot)))
          (else
            (local.set $target (f64.mul (local.get $cte) (f64.sub (local.get $t) (local.get $Ts))))
            (local.set $x (f64.div (f64.sub (local.get $t) (local.get $cut)) (local.get $spacing)))
            (local.set $i (i32.trunc_sat_f64_s (local.get $x)))
            (local.set $x (f64.sub (local.get $x) (f64.convert_i32_s (local.get $i))))
            (local.set $i (i32.add (local.get $tab) (i32.shl (local.get $i) (i32.const 3))))
            (local.set $rate (f64.load (local.get $i)))
            (local.set $rate (f64.add (local.get $rate)
              (f64.mul (local.get $x) (f64.sub (f64.load offset=8 (local.get $i)) (local.get $rate)))))))
        (local.set $e (f64.load (i32.add (local.get $eps) (local.get $v))))
        (f64.store (i32.add (local.get $eps) (local.get $v))
          (f64.add (local.get $e) (f64.mul (f64.sub (local.get $target) (local.get $e)) (local.get $rate)))))
      (local.set $v (i32.add (local.get $v) (i32.const 8)))
      (br_if $relax (i32.lt_u (local.get $v) (local.get $end))))))
