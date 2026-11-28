pub fn animation_scale(role:&serde_json::Value)->Result<f64,String>{
    match role.get("animation_scale") {
        None=>Ok(1.0),
        Some(value)=>value.as_f64().filter(|scale|scale.is_finite()&&(0.5..=2.0).contains(scale))
            .ok_or_else(||"角色动画比例需为 50%–200%".to_owned()),
    }
}

pub fn window_size(scale:f64)->(f64,f64){(640.0*scale,360.0*scale+130.0)}

pub fn bottom_center(position:(i32,i32),old:(u32,u32),new:(u32,u32))->(i32,i32){
    (position.0+(old.0 as i32-new.0 as i32)/2,position.1+old.1 as i32-new.1 as i32)
}

#[cfg(test)]mod tests{
    use super::*;
    #[test]fn default_and_bounds(){
        assert_eq!(animation_scale(&serde_json::json!({})).unwrap(),1.0);
        assert_eq!(window_size(1.0),(640.0,490.0));
        assert_eq!(window_size(0.5),(320.0,310.0));
        assert_eq!(window_size(2.0),(1280.0,850.0));
        for value in [serde_json::json!(0.49),serde_json::json!(2.01),serde_json::json!(true),serde_json::json!("1.25"),serde_json::Value::Null]{
            assert!(animation_scale(&serde_json::json!({"animation_scale":value})).is_err());
        }
    }
    #[test]fn resize_keeps_feet_and_center_in_place(){
        assert_eq!(bottom_center((400,500),(640,490),(960,670)),(240,320));
        assert_eq!(bottom_center((240,320),(960,670),(640,490)),(400,500));
    }
}
