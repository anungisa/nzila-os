/** Source collection only. Vitest's public list formatter omits skipped native suites when no fixture is admitted.
 * Keep their real declarations visible without invoking environments, setup files, hooks or provisioning. */
import {createVitest} from 'vitest/node'
const request=JSON.parse(process.argv[2]??'null')
if(!request||!Array.isArray(request.files)||request.files.some(value=>typeof value!=='string'))throw Error('Exact source file list required')
const context=await createVitest({root:process.cwd(),...(request.config?{config:request.config}:{project:['union-eyes']}),watch:false,maxWorkers:1,reporters:[]})
try{
 const result=await context.collect(request.files,{staticParse:true,staticParseConcurrency:1})
 if(result.unhandledErrors.length)throw new AggregateError(result.unhandledErrors,'Source collection failed')
 const files=result.testModules.map(module=>{
  const errors=[...module.errors(),...Array.from(module.children.allSuites()).flatMap(suite=>suite.errors())]
  if(errors.length)throw new AggregateError(errors,'Source declaration failed')
  return{file:module.moduleId,projectName:module.project.name,tests:Array.from(module.children.allTests()).filter(test=>!request.grep||new RegExp(request.grep).test(test.fullName)).map(test=>({name:test.fullName,declaredState:test.result().state,executed:false}))}
 })
 if(files.length!==request.files.length||files.some(file=>file.tests.length===0))throw Error('Every selected file must disclose its real test declarations')
 process.stdout.write(JSON.stringify(files,null,2)+'\n')
}finally{await context.close()}
